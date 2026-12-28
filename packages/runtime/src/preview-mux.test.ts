import {
  encodePreviewFrame,
  encodePreviewJson,
  PREVIEW_FRAME,
  PREVIEW_MAX_MESSAGE_BYTES,
  PREVIEW_PIECE_BYTES,
  PREVIEW_WINDOW_BYTES,
  type PreviewOpen,
} from '@podium/protocol'
import { describe, expect, it, vi } from 'vitest'
import { PreviewMux, type PreviewStream, type PreviewStreamHandler } from './preview-mux'

const GET: PreviewOpen = { kind: 'http', method: 'GET', path: '/', headers: [], body: false }
const POST: PreviewOpen = { ...GET, method: 'POST', body: true }
const SOCKET: PreviewOpen = { kind: 'websocket', path: '/', headers: [], protocols: [] }
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

/** One end's socket: frames go straight to the other mux, unless `full` holds them back. */
function wire() {
  const state = {
    sent: [] as number[],
    buffered: 0,
    resume: undefined as (() => void) | undefined,
    peer: undefined as PreviewMux | undefined,
    broken: [] as string[],
  }
  return {
    state,
    socket: {
      send: (frame: Uint8Array<ArrayBuffer>) => {
        state.sent.push(frame[0] as number)
        state.peer?.receive(frame)
        return true
      },
      bufferedAmount: () => state.buffered,
      onceDrained: (resume: () => void) => {
        state.resume = resume
      },
    },
  }
}

function pair(answer: (open: PreviewOpen, stream: () => PreviewStream) => PreviewStreamHandler) {
  const server = wire()
  const daemon = wire()
  const streams: PreviewStream[] = []
  const serverMux = new PreviewMux({
    socket: server.socket,
    onBroken: (reason) => server.state.broken.push(reason),
  })
  const daemonMux = new PreviewMux({
    socket: daemon.socket,
    onOpen: (open, attach) => {
      let stream: PreviewStream | undefined
      stream = attach(answer(open, () => stream as PreviewStream))
      streams.push(stream)
    },
    onBroken: (reason) => daemon.state.broken.push(reason),
  })
  server.state.peer = daemonMux
  daemon.state.peer = serverMux
  return { server: server.state, daemon: daemon.state, serverMux, daemonMux, streams }
}

function opened(mux: PreviewMux, open: PreviewOpen, handler: PreviewStreamHandler): PreviewStream {
  const stream = mux.openStream(open, handler)
  if (typeof stream === 'string') throw new Error(stream)
  return stream
}

describe('the streams of one preview socket (POD-25)', () => {
  it('carries a request body and its answer, and forgets the stream when both are complete', async () => {
    const taken: Uint8Array[] = []
    const p = pair((_open, stream) => ({
      data: (piece) => {
        taken.push(piece)
        stream().consumed(piece.byteLength)
      },
      end: () => {
        stream().sendHead({ kind: 'http', status: 200, statusText: 'OK', headers: [] })
        void stream().write(Buffer.concat(taken))
        stream().end()
      },
      ended: () => {},
    }))
    const back: Uint8Array[] = []
    const ended = vi.fn()
    const body = Buffer.alloc(PREVIEW_WINDOW_BYTES * 3 + 17, 7)
    const stream = opened(p.serverMux, POST, {
      data: (piece) => {
        back.push(piece)
        stream.consumed(piece.byteLength)
      },
      end: ended,
      ended: vi.fn(),
    })
    expect(await stream.write(body)).toBe(true)
    stream.end()
    await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce())
    expect(Buffer.concat(back).equals(body)).toBe(true)
    expect(Math.max(...back.map((piece) => piece.byteLength))).toBe(PREVIEW_PIECE_BYTES)
    expect([p.serverMux.size, p.daemonMux.size]).toEqual([0, 0])
  })

  it('a reader that takes nothing stops its own sender at one window, and no other stream', async () => {
    const p = pair(() => ({ ended: () => {} }))
    let slow = 0
    let fast = 0
    p.serverMux.openStream(GET, { data: (piece) => (slow += piece.byteLength), ended: () => {} })
    const other = opened(p.serverMux, GET, {
      data: (piece) => {
        fast += piece.byteLength
        other.consumed(piece.byteLength)
      },
      ended: () => {},
    })
    const size = PREVIEW_WINDOW_BYTES * 4
    let slowDone = false
    void p.streams[0]?.write(new Uint8Array(size)).then(() => {
      slowDone = true
    })
    expect(await p.streams[1]?.write(new Uint8Array(size))).toBe(true)
    await tick()
    expect({ slow, fast, slowDone }).toEqual({
      slow: PREVIEW_WINDOW_BYTES,
      fast: size,
      slowDone: false,
    })
  })

  it('a full socket holds everything back; then a WebSocket goes before the bodies', async () => {
    const p = pair(() => ({ ended: () => {} }))
    const order: string[] = []
    const body = opened(p.serverMux, GET, {
      data: () => order.push('body'),
      ended: () => {},
    })
    p.serverMux.openStream(SOCKET, {
      message: () => {
        order.push('hot reload')
      },
      ended: () => {},
    })
    expect(body).toBeDefined()
    p.daemon.buffered = Number.MAX_SAFE_INTEGER
    void p.streams[0]?.write(new Uint8Array(PREVIEW_PIECE_BYTES * 2))
    void p.streams[1]?.sendMessage('update')
    await tick()
    expect(order).toEqual([])
    p.daemon.buffered = 0
    p.daemon.resume?.()
    await tick()
    expect([...order].sort()).toEqual(['body', 'body', 'hot reload'])
    // The order on the socket, whatever the delivery's own turn.
    expect(p.daemon.sent.slice(-3)).toEqual([
      PREVIEW_FRAME.textLast,
      PREVIEW_FRAME.data,
      PREVIEW_FRAME.data,
    ])
  })

  it('a message larger than the window arrives whole, and its kind is kept', async () => {
    const p = pair(() => ({ ended: () => {} }))
    const got: (string | Uint8Array)[] = []
    p.serverMux.openStream(SOCKET, {
      message: (message) => {
        got.push(message)
      },
      ended: () => {},
    })
    const text = 'é'.repeat(PREVIEW_WINDOW_BYTES)
    expect(await p.streams[0]?.sendMessage(text)).toBe(true)
    expect(await p.streams[0]?.sendMessage(new Uint8Array([1, 2]))).toBe(true)
    expect(await p.streams[0]?.sendMessage('')).toBe(true)
    await tick()
    expect(got[0]).toBe(text)
    expect([...(got[1] as Uint8Array)]).toEqual([1, 2])
    expect(got[2]).toBe('')
  })

  it('a slow page holds the app back, and a close comes after the messages before it', async () => {
    const p = pair(() => ({ ended: () => {} }))
    const heard: string[] = []
    let take: (() => void) | undefined
    p.serverMux.openStream(SOCKET, {
      message: async (message) => {
        await new Promise<void>((resolve) => {
          take = resolve
        })
        heard.push(String(message).slice(0, 5))
      },
      ended: (why) => heard.push(why.kind),
    })
    const app = p.streams[0] as PreviewStream
    await app.sendMessage(`first${'x'.repeat(PREVIEW_WINDOW_BYTES - 5)}`)
    const second = vi.fn()
    void app.sendMessage(`second${'x'.repeat(PREVIEW_WINDOW_BYTES)}`).then(second)
    app.close({ code: 1000, reason: 'bye' })
    await tick()
    expect(second).not.toHaveBeenCalled()
    take?.()
    await tick()
    expect(second).toHaveBeenCalledOnce()
    take?.()
    await tick()
    expect(heard).toEqual(['first', 'secon', 'close'])
  })

  it('a message over the limit ends its stream only', () => {
    const p = pair(() => ({ ended: () => {} }))
    const ended = vi.fn()
    p.serverMux.openStream(SOCKET, { ended })
    const piece = new Uint8Array(PREVIEW_PIECE_BYTES)
    for (let sent = 0; sent <= PREVIEW_MAX_MESSAGE_BYTES; sent += piece.byteLength)
      p.serverMux.receive(encodePreviewFrame(PREVIEW_FRAME.binary, 1, piece))
    expect(ended).toHaveBeenCalledOnce()
    expect(ended.mock.calls[0]?.[0]).toMatchObject({ reset: { code: 'too-large' } })
    expect(p.server.broken).toEqual([])
  })

  it('the end of the tunnel reaches every stream once, and nothing is sent after it', async () => {
    const p = pair(() => ({ ended: () => {} }))
    const ended = vi.fn()
    const stream = opened(p.serverMux, POST, { ended })
    p.serverMux.openStream(SOCKET, { ended })
    p.daemon.buffered = Number.MAX_SAFE_INTEGER
    p.serverMux.end('signed out')
    p.serverMux.end('again')
    expect(ended.mock.calls).toEqual([
      [{ kind: 'tunnel', reason: 'signed out' }],
      [{ kind: 'tunnel', reason: 'signed out' }],
    ])
    expect(await stream.write(new Uint8Array(3))).toBe(false)
    expect(p.serverMux.openStream(GET, { ended })).toBe('tunnel-closed')
  })

  it.each([
    ['no frame', new Uint8Array([1])],
    ['an unknown type', new Uint8Array([99, 0, 0, 0, 1])],
    ['a stream the daemon opens', encodePreviewJson(PREVIEW_FRAME.open, 9, GET)],
    ['data past the window', encodePreviewFrame(3, 1, new Uint8Array(PREVIEW_WINDOW_BYTES + 1))],
    ['a head of the other kind', encodePreviewJson(2, 1, { kind: 'websocket', protocol: '' })],
    ['credit nobody owed', encodePreviewFrame(9, 1, new Uint8Array([0, 0, 0, 1]))],
    ['a WebSocket message on a request', encodePreviewFrame(5, 1, new Uint8Array(1))],
  ])('%s ends the whole tunnel', (_name, frame) => {
    const p = pair(() => ({ ended: () => {} }))
    const ended = vi.fn()
    p.serverMux.openStream(GET, { ended })
    p.serverMux.receive(frame)
    expect(p.server.broken).toHaveLength(1)
    expect(ended).toHaveBeenCalledOnce()
  })

  it('frames of a stream this side already ended are ignored', () => {
    const p = pair(() => ({ ended: () => {} }))
    const stream = opened(p.serverMux, GET, { ended: () => {} })
    stream.reset('cancelled')
    p.serverMux.receive(encodePreviewFrame(PREVIEW_FRAME.data, 1, new Uint8Array(9)))
    expect(p.server.broken).toEqual([])
  })

  it('the daemon refuses a stream number used before', () => {
    const p = pair(() => ({ ended: () => {} }))
    p.serverMux.openStream(GET, { ended: () => {} })
    p.daemonMux.receive(encodePreviewJson(PREVIEW_FRAME.open, 1, GET))
    expect(p.daemon.broken).toHaveLength(1)
  })

  it('sends no open the machine would take for a broken peer', () => {
    const p = pair(() => ({ ended: () => {} }))
    const ended = vi.fn()
    p.serverMux.openStream(GET, { ended })
    const sent = p.server.sent.length
    const odd: PreviewOpen[] = [
      { ...GET, method: 'A B' },
      { ...GET, path: 'a' },
      { ...GET, headers: Array.from({ length: 1_001 }, () => ['a', 'b']) },
      { ...SOCKET, protocols: Array.from({ length: 33 }, (_, i) => `p${i}`) },
    ]
    for (const open of odd) expect(p.serverMux.openStream(open, { ended })).toBe('bad-request')
    const large: PreviewOpen = { ...GET, headers: [['a', 'b'.repeat(256 * 1024)]] }
    expect(p.serverMux.openStream(large, { ended })).toBe('too-large')
    expect(p.server.sent).toHaveLength(sent)
    expect(p.daemon.broken).toEqual([])
    expect(p.serverMux.size).toBe(1)
    expect(ended).not.toHaveBeenCalled()
  })

  it('an answer no preview can carry ends its own stream only', () => {
    const p = pair(() => ({ ended: () => {} }))
    const other = vi.fn()
    p.serverMux.openStream(GET, { ended: other })
    const heads: Parameters<PreviewStream['sendHead']>[0][] = [
      { kind: 'http', status: 999, statusText: '', headers: [] },
      { kind: 'http', status: 101, statusText: '', headers: [] },
      {
        kind: 'http',
        status: 200,
        statusText: '',
        headers: Array.from({ length: 1_001 }, () => ['a', 'b']),
      },
    ]
    for (const head of heads) {
      const ended = vi.fn()
      p.serverMux.openStream(GET, { ended })
      expect(p.streams.at(-1)?.sendHead(head)).toBe(false)
      expect(ended.mock.calls).toMatchObject([[{ kind: 'reset', reset: { code: 'app-failed' } }]])
    }
    expect(p.server.broken).toEqual([])
    expect(other).not.toHaveBeenCalled()
    expect(p.serverMux.size).toBe(1)
  })

  it.each([
    [
      'throws',
      () => {
        throw new Error('no')
      },
    ],
    ['rejects', async () => await Promise.reject(new Error('no'))],
  ])('a reader that %s ends its stream on both ends, and is told once', async (_how, message) => {
    const far = vi.fn()
    const p = pair(() => ({ ended: far }))
    const near = vi.fn()
    const read = vi.fn(message)
    p.serverMux.openStream(SOCKET, { message: read, ended: near })
    void p.streams[0]?.sendMessage('one')
    void p.streams[0]?.sendMessage('two')
    await tick()
    expect(read).toHaveBeenCalledOnce()
    expect(near.mock.calls).toMatchObject([[{ kind: 'reset', reset: { code: 'cancelled' } }]])
    expect(far).toHaveBeenCalledOnce()
    expect([p.serverMux.size, p.daemonMux.size]).toEqual([0, 0])
  })
})
