import { asMachineId } from '@podium/model'
import type { PreviewConnectAnswer, PreviewConnectRequest } from '@podium/protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GatewaySocket } from '../../gateway/ws-send'
import { MachineQueryRefused } from '../machine-queries/refusal'
import type { ControlOutcome } from '../machine-queries/service'
import {
  type PreviewAccess,
  type PreviewAttach,
  PreviewRelay,
  previewRequestHeaders,
} from './relay'

afterEach(() => vi.useRealTimers())

const TARGET = {
  machineId: asMachineId('preview-machine'),
  port: 5173,
  chosen: { how: 'typed' },
  origin: 'https://abc.preview.example',
} as const
const yes: PreviewAccess = { maintain: async () => true }
const answered: ControlOutcome<PreviewConnectAnswer> = { status: 'answered', answer: { ok: true } }

function fixture(
  answer: () => Promise<ControlOutcome<PreviewConnectAnswer>> = async () => answered,
) {
  const asks: PreviewConnectRequest[] = []
  const relay = new PreviewRelay({
    connect: async (_machineId, request) => {
      asks.push(request)
      return await answer()
    },
  })
  const dial = (ticket = asks.at(-1)?.ticket ?? '') =>
    relay.upgrade(
      new Request('https://podium.example/preview-stream', {
        headers: { authorization: `Bearer ${ticket}` },
      }),
    )
  return { relay, asks, dial }
}

function socket() {
  const terminate = vi.fn()
  const ws = {
    readyState: 1,
    bufferedAmount: 0,
    sendBinary: (frame: Uint8Array) => frame.byteLength,
    terminate,
    on() {
      return this
    },
  }
  return { ws: ws as unknown as GatewaySocket, terminate }
}

describe('what the app sees of a browser request (POD-25)', () => {
  const toApp = (headers: [string, string][]) => previewRequestHeaders(headers, TARGET)

  it("removes Podium's cookies and headers, and keeps the app's", () => {
    expect(
      toApp([
        [
          'Cookie',
          'a=1; podium.session_token=s; __Secure-podium.session_token=s; podium_session=s; b=x=y',
        ],
        ['Podium-Workspace-Id', 'ws'],
        ['X-Podium-Member', 'm'],
        ['x-podium-peer-address', '127.0.0.1'],
        ['X-Forwarded-For', '192.0.2.1'],
        ['Forwarded', 'for=192.0.2.1'],
        ['Accept', '*/*'],
      ]),
    ).toEqual([
      ['Cookie', 'a=1; b=x=y'],
      ['Accept', '*/*'],
    ])
    for (const name of [
      '__Secure-podium.session_token',
      '__Host-podium.session_token',
      '__Host-Http-podium.session_token',
      '__host-http-PODIUM.two_factor',
      'podium',
    ])
      expect(toApp([['cookie', `${name}=s`]]), name).toEqual([])
    expect(toApp([['cookie', 'podiumtheme=dark']])).toEqual([['cookie', 'podiumtheme=dark']])
  })

  it("rewrites the preview's own address, and leaves another site's for the app to refuse", () => {
    expect(
      toApp([
        ['Origin', 'https://abc.preview.example'],
        ['Referer', 'https://abc.preview.example/a?b=1'],
      ]),
    ).toEqual([
      ['Origin', 'http://localhost:5173'],
      ['Referer', 'http://localhost:5173/a?b=1'],
    ])
    const foreign: [string, string][] = [
      ['Origin', 'https://abc.preview.example.evil.example'],
      ['Referer', 'https://abc.preview.example.evil.example/'],
      ['Origin', 'null'],
    ]
    expect(toApp(foreign)).toEqual(foreign)
  })
})

describe('opening a preview (POD-25)', () => {
  it('asks no machine without access, also when the check fails', async () => {
    const f = fixture()
    for (const maintain of [
      async () => false,
      async () => {
        throw new Error('database')
      },
    ])
      await expect(f.relay.open(TARGET, { maintain })).rejects.toMatchObject({
        reason: 'forbidden',
      })
    expect(f.asks).toEqual([])
  })

  it('a ticket is good for one dial, and only the one that was made', async () => {
    const f = fixture()
    const opening = f.relay.open(TARGET, yes)
    await vi.waitFor(() => expect(f.asks).toHaveLength(1))
    expect(((await f.dial('')) as Response).status).toBe(401)
    expect(((await f.dial('a'.repeat(43))) as Response).status).toBe(401)
    const first = (await f.dial()) as PreviewAttach
    expect(((await f.dial()) as Response).status).toBe(401)
    first.open(socket().ws)
    expect((await opening).open).toBe(true)
  })

  it('a ticket whose access ended before the dial is refused', async () => {
    const f = fixture()
    const maintain = vi.fn(async () => true)
    void f.relay.open(TARGET, { maintain }).catch(() => {})
    await vi.waitFor(() => expect(f.asks).toHaveLength(1))
    maintain.mockResolvedValue(false)
    expect(((await f.dial()) as Response).status).toBe(401)
  })

  it('an unknown outcome waits for the dial, then expires and leaves no usable ticket', async () => {
    vi.useFakeTimers()
    const f = fixture(async () => ({ status: 'unknown', message: 'The action may have happened.' }))
    const opening = f.relay.open(TARGET, yes)
    const outcome = expect(opening).rejects.toMatchObject({ reason: 'no-answer' })
    await vi.advanceTimersByTimeAsync(19_000)
    expect(f.asks).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_001)
    await outcome
    expect(((await f.dial()) as Response).status).toBe(401)
  })

  it.each([
    ['machine-offline', 'machine-offline'],
    ['machine-too-old', 'machine-too-old'],
  ] as const)('a machine that cannot be asked is %s at once', async (refusal, reason) => {
    const f = fixture(async () => {
      throw new MachineQueryRefused(refusal, refusal)
    })
    await expect(f.relay.open(TARGET, yes)).rejects.toMatchObject({ reason })
    expect(((await f.dial()) as Response).status).toBe(401)
  })

  it.each([
    ['its time is up', undefined],
    ['the machine said no', { ok: false, error: 'No.' }],
  ] as const)('a dial that finishes after %s leaves no tunnel', async (_when, no) => {
    vi.useFakeTimers()
    let say: (outcome: ControlOutcome<PreviewConnectAnswer>) => void = () => {}
    const f = fixture(
      () =>
        new Promise((resolve) => {
          say = resolve
        }),
    )
    const outcome = expect(f.relay.open(TARGET, yes)).rejects.toMatchObject({
      reason: no ? 'refused' : 'no-answer',
    })
    await vi.advanceTimersByTimeAsync(0)
    // The ticket is taken in time; the socket opens too late.
    const late = (await f.dial()) as PreviewAttach
    if (no) say({ status: 'answered', answer: no })
    else await vi.advanceTimersByTimeAsync(20_001)
    await outcome
    const { ws, terminate } = socket()
    late.open(ws)
    expect(terminate).toHaveBeenCalledOnce()
    expect(await late.maintain()).toBe(false)
    expect((f.relay as unknown as { tunnels: Set<unknown> }).tunnels.size).toBe(0)
  })

  it("the machine's no is told in its words", async () => {
    const f = fixture(async () => ({
      status: 'answered',
      answer: { ok: false, error: "Port 5173 is one of Podium's own." },
    }))
    await expect(f.relay.open(TARGET, yes)).rejects.toMatchObject({
      reason: 'refused',
      message: "Port 5173 is one of Podium's own.",
    })
  })

  it('ends everything at once when its access does', async () => {
    const f = fixture()
    let allowed = true
    const opening = f.relay.open(TARGET, { maintain: async () => allowed, credentialId: 'device' })
    await vi.waitFor(() => expect(f.asks).toHaveLength(1))
    const attach = (await f.dial()) as PreviewAttach
    expect(attach.credentialId).toBe('device')
    const { ws, terminate } = socket()
    attach.open(ws)
    const tunnel = await opening
    const request = expect(
      tunnel.fetch({ method: 'GET', path: '/', headers: [] }),
    ).rejects.toMatchObject({ code: 'tunnel-closed' })
    expect(await attach.maintain()).toBe(true)
    allowed = false
    expect(await attach.maintain()).toBe(false)
    expect(terminate).toHaveBeenCalledOnce()
    await request
    expect(await tunnel.closed).toBe('closed')
    await expect(tunnel.fetch({ method: 'GET', path: '/', headers: [] })).rejects.toMatchObject({
      code: 'tunnel-closed',
    })
  })

  it('runs 64 requests at once; the rest wait their turn, and a cancelled one leaves the line', async () => {
    const f = fixture()
    const opening = f.relay.open(TARGET, yes)
    await vi.waitFor(() => expect(f.asks).toHaveLength(1))
    const sent = vi.fn((frame: Uint8Array) => frame.byteLength)
    const { ws } = socket()
    Object.assign(ws, { sendBinary: sent })
    ;((await f.dial()) as PreviewAttach).open(ws)
    const tunnel = await opening
    const running = new AbortController()
    const ask = (signal: AbortSignal) =>
      tunnel.fetch({ method: 'GET', path: '/', headers: [], signal }).catch(() => {})
    void ask(running.signal)
    for (let i = 1; i < 64; i += 1) void ask(new AbortController().signal)
    const waiting = new AbortController()
    const left = tunnel.fetch({ method: 'GET', path: '/w', headers: [], signal: waiting.signal })
    void ask(new AbortController().signal)
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(64))
    waiting.abort()
    await expect(left).rejects.toMatchObject({ code: 'cancelled' })
    // The reset of the cancelled one, then the open of the next in line.
    running.abort()
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(66))
    tunnel.close()
  })
})
