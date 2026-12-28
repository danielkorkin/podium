import { asMachineId, asUserId, type UserId } from '@podium/model'
import type { PreviewOpenInput } from '@podium/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NativeServer } from '../../gateway/native-socket'
import { servePreview } from './listener'
import {
  type LivePreview,
  LivePreviews,
  PREVIEW_IDLE_MS,
  type PreviewAddresses,
  type PreviewOpener,
} from './live-previews'
import type { PreviewAccess, PreviewRelay, PreviewTarget } from './relay'
import { PreviewViews } from './views'

const ALICE = asUserId('alice')
const INPUT: PreviewOpenInput = {
  machineId: asMachineId('m'),
  root: '/work/app',
  port: 5173,
  how: 'detected',
}
let addresses: PreviewAddresses
let checkouts: string[]
let recheck: (member?: UserId) => void
let published: [string, string][]
let dials: { target: PreviewTarget; access: PreviewAccess; close: ReturnType<typeof vi.fn> }[]
let previews: LivePreviews
let views: PreviewViews

beforeEach(() => {
  vi.useFakeTimers()
  addresses = { localPort: 4000 }
  checkouts = [INPUT.root]
  published = []
  dials = []
  views = new PreviewViews((id, value) => published.push([id, value.state]))
  previews = new LivePreviews({
    relay: {
      open: async (target: PreviewTarget, access: PreviewAccess) => {
        const close = vi.fn()
        dials.push({ target, access, close })
        return {
          open: true,
          closed: new Promise(() => {}),
          close,
          fetch: async () => ({ status: 200, statusText: 'OK', headers: [], body: null }),
        }
      },
    } as unknown as PreviewRelay,
    views,
    addresses: () => addresses,
    hasCheckout: async (_machine, root) => checkouts.includes(root),
    isOwnTask: async () => true,
    hasOnePerson: async () => true,
    frameAncestors: ['tauri://localhost'],
    onChange: (listener) => {
      recheck = listener
      return () => {}
    },
  })
})
afterEach(() => {
  previews.dispose()
  vi.useRealTimers()
})

const opener = (over: Partial<PreviewOpener> = {}): PreviewOpener => ({
  memberId: ALICE,
  credentialId: 'device',
  mayUse: async () => true,
  page: 'http://localhost:18787',
  onThisComputer: true,
  ...over,
})
const opened = async (by = opener(), input = INPUT) => {
  const answer = await previews.open(input, by)
  if (!answer.ok) throw new Error(answer.message)
  const label = new URL(answer.url).hostname.split('.')[0]!
  const kind = answer.thisComputerOnly ? 'localhost' : 'domain'
  const at = (): LivePreview | undefined => previews.at(label, kind)
  return { ...answer, label, at }
}

describe('who gets a preview', () => {
  it('is whoever may use the machine and names a checkout it has', async () => {
    expect((await opened()).url).toMatch(/^http:\/\/[a-z2-7]{26}\.localhost:4000\/$/)
    const refused = { ok: false, reason: 'no-access' }
    expect(await previews.open(INPUT, opener({ mayUse: async () => false }))).toMatchObject(refused)
    // A folder inside a checkout, or beside it, is not one.
    for (const root of ['/work/app/src', '/work', '/'])
      expect(await previews.open({ ...INPUT, root }, opener()), root).toMatchObject(refused)
  })

  it('is told what is missing on another device', async () => {
    const phone = opener({ onThisComputer: false, page: 'https://podium.example.com' })
    expect(await previews.open(INPUT, phone)).toMatchObject({ reason: 'needs-domain' })
    addresses = { localPort: 4000, refusal: 'It shares cookies.' }
    expect(await previews.open(INPUT, phone)).toMatchObject({ message: 'It shares cookies.' })
    addresses = { localPort: 4000, domain: 'previews.example.net' }
    expect(await opened(phone)).toMatchObject({
      url: expect.stringMatching(/^https:\/\/[a-z2-7]{26}\.previews\.example\.net\/$/),
      thisComputerOnly: false,
    })
    // Podium opened at an address on the preview domain's own site.
    expect(
      await previews.open(INPUT, { ...phone, page: 'https://podium.example.net' }),
    ).toMatchObject({ reason: 'needs-domain' })
    addresses = {}
    expect(await previews.open(INPUT, opener())).toMatchObject({ reason: 'unavailable' })
  })

  it('keeps the address of a preview that is open, for the same device only', async () => {
    const first = await opened()
    expect((await opened()).url).toBe(first.url)
    expect((await opened(opener({ credentialId: 'other' }))).url).not.toBe(first.url)
    expect((await opened(opener({ memberId: asUserId('bob') }))).url).not.toBe(first.url)
    expect((await opened(opener(), { ...INPUT, port: 5174 })).url).not.toBe(first.url)
    expect((await opened(opener(), { ...INPUT, how: 'typed' })).url).not.toBe(first.url)
  })
})

describe('when a preview ends', () => {
  let allowed = true
  it('is a minute after the last view', async () => {
    const preview = await opened()
    views.start(preview.viewId)
    await vi.advanceTimersByTimeAsync(10 * PREVIEW_IDLE_MS)
    expect(views.snapshot(preview.viewId)).toEqual({ state: 'open' })
    views.stop(preview.viewId)
    await vi.advanceTimersByTimeAsync(PREVIEW_IDLE_MS - 1)
    expect(preview.at()).toBeDefined()
    // Back in time, and gone again: the minute starts over.
    views.start(preview.viewId)
    views.stop(preview.viewId)
    await vi.advanceTimersByTimeAsync(PREVIEW_IDLE_MS - 1)
    const done = preview.at()!.use()
    await vi.advanceTimersByTimeAsync(10 * PREVIEW_IDLE_MS)
    expect(preview.at()).toBeDefined()
    done()
    done()
    await vi.advanceTimersByTimeAsync(PREVIEW_IDLE_MS)
    expect(preview.at()).toBeUndefined()
    expect(published).toEqual([[preview.viewId, 'ended']])
    expect(views.snapshot(preview.viewId)).toEqual({ state: 'ended' })
    expect((await opened()).url).not.toBe(preview.url)
  })

  it.each<[string, { gone?: true; member?: UserId }]>([
    ['the checkout is gone', { gone: true }],
    ['the person lost the machine', {}],
    ['the person signed out elsewhere', { member: ALICE }],
  ])('is at once when %s', async (_why, how) => {
    allowed = true
    const preview = await opened(opener({ mayUse: async () => allowed }))
    views.start(preview.viewId)
    const signal = preview.at()!.signal
    await preview.at()!.tunnel()
    recheck(asUserId('bob'))
    await vi.advanceTimersByTimeAsync(0)
    expect(preview.at()).toBeDefined()
    if (how.gone) checkouts = []
    else allowed = false
    // Only the signal ends it here: the tunnel's own check would, up to 15 seconds later.
    recheck(how.member)
    await vi.advanceTimersByTimeAsync(0)
    expect(preview.at()).toBeUndefined()
    expect(signal.aborted).toBe(true)
    expect(dials[0]!.close).toHaveBeenCalled()
    expect(await dials[0]!.access.maintain()).toBe(false)
  })
  it('is before this returns when its device signs out, and not for another device', async () => {
    const preview = await opened()
    const other = await opened(opener({ credentialId: 'other' }))
    await preview.at()!.tunnel()
    previews.revokeCredential('device')
    expect(preview.at()).toBeUndefined()
    expect(other.at()).toBeDefined()
    expect(dials[0]!.access.credentialId).toBe('device')
  })

  it('is when the check itself fails', async () => {
    let broken = false
    const preview = await opened(
      opener({
        mayUse: async () => {
          if (broken) throw new Error('no database')
          return true
        },
      }),
    )
    broken = true
    recheck()
    await vi.advanceTimersByTimeAsync(0)
    expect(preview.at()).toBeUndefined()
  })
})

it('dials the machine for the port and checkout it was opened for', async () => {
  const preview = await opened()
  await Promise.all([preview.at()!.tunnel(), preview.at()!.tunnel()])
  expect(dials.map((dial) => dial.target)).toEqual([
    {
      machineId: 'm',
      port: 5173,
      chosen: { how: 'detected', checkout: '/work/app' },
      origin: preview.url.slice(0, -1),
    },
  ])
})

describe('what a browser gets at the preview port', () => {
  const SAFARI =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15'
  const CHROME =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Safari/537.36'
  const PHONE_CHROME =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/160.0.0.0 Mobile/15E148 Safari/604.1'
  const status = async (
    host: string,
    headers: Record<string, string> = {},
    peer = '127.0.0.1',
  ): Promise<number | undefined> =>
    (
      await servePreview(
        new Request('http://x/', { headers: { accept: 'text/html', ...headers, host } }),
        { requestIP: () => ({ address: peer }) } as unknown as NativeServer<never>,
        { find: (label, kind) => previews.at(label, kind), domain: 'previews.example.net' },
      )
    )?.status

  it('is the app only under the name of an open preview, at the address it was opened for', async () => {
    const { label } = await opened()
    expect(await status(`${label}.localhost:4000`)).toBe(200)
    expect(await status(`${label}.previews.example.net`)).toBe(404)
    expect(await status('localhost:4000')).toBe(404)
    expect(await status(`${'a'.repeat(26)}.localhost:4000`)).toBe(404)
    // From another computer, or through a proxy on this one.
    expect(await status(`${label}.localhost:4000`, {}, '192.0.2.7')).toBe(404)
    expect(await status(`${label}.localhost:4000`, { 'x-forwarded-for': '192.0.2.7' })).toBe(404)
  })

  it('is never a page of its own at *.localhost in WebKit, whatever the browser is called', async () => {
    const { label } = await opened()
    const host = `${label}.localhost:4000`
    const at = (agent: string, dest?: string, accept = 'text/html,*/*;q=0.8') =>
      status(host, { 'user-agent': agent, accept, ...(dest ? { 'sec-fetch-dest': dest } : {}) })
    for (const agent of [SAFARI, PHONE_CHROME]) {
      expect(await at(agent, 'document')).toBe(403)
      // It cannot tell, so it refuses a page load and lets the page's own files through.
      expect(await at(agent)).toBe(403)
      expect(await at(agent, undefined, '*/*')).toBe(200)
      expect(await at(agent, 'iframe')).toBe(200)
      expect(await at(agent, 'script', '*/*')).toBe(200)
    }
    expect(await at(CHROME, 'document')).toBe(200)
    expect(await at('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0')).toBe(
      200,
    )
  })

  it('is a tab in every browser under a preview domain', async () => {
    addresses = { localPort: 4000, domain: 'previews.example.net' }
    const { label } = await opened()
    expect(
      await status(`${label}.previews.example.net`, {
        'user-agent': SAFARI,
        'sec-fetch-dest': 'document',
        'x-forwarded-for': '192.0.2.7',
      }),
    ).toBe(200)
  })
})
