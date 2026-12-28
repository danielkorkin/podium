/**
 * THE PREVIEWS THIS MACHINE SERVES (POD-25): one outgoing socket to the server per open preview,
 * dialled with the one-use ticket of `preview.connect`. The machine opens no port for it.
 *
 * A tunnel is bound to one loopback port for its life; `app-connection.ts` checks that port before
 * the dial and before every connection to the app. Nothing is stored: a tunnel ends with its socket,
 * with the machine's link, or with the daemon.
 */
import { createLogger } from '@podium/logger'
import {
  PREVIEW_FRAME_HEADER_BYTES,
  PREVIEW_MAX_HEAD_BYTES,
  type PreviewConnectAnswer,
  type PreviewConnectRequest,
} from '@podium/protocol'
import { PreviewMux } from '@podium/runtime/preview-mux'
import WebSocket, { type RawData } from 'ws'
import { AppConnector, AppFailure, type PreviewPortPolicy } from './app-connection'
import { serveHttp, serveWebSocket } from './app-requests'

const log = createLogger('daemon:preview')

const MAX_TUNNELS = 32
const DIAL_TIMEOUT_MS = 15_000
/** `ws` has no drain event: how often a full socket is looked at again. */
const DRAIN_POLL_MS = 5

export interface PreviewTunnelsDeps {
  /** The attach address, asked of the live directory before each dial. */
  readonly endpoint: () => string | Promise<string>
  readonly ports: PreviewPortPolicy
}

export class PreviewTunnels {
  private readonly open = new Set<() => void>()

  constructor(private readonly deps: PreviewTunnelsDeps) {}

  get size(): number {
    return this.open.size
  }

  /** Answered once the socket is open: the server then has its other end. */
  async connect(ask: PreviewConnectRequest): Promise<PreviewConnectAnswer> {
    if (this.open.size >= MAX_TUNNELS)
      return { ok: false, error: 'This machine already serves as many previews as it can.' }
    const app = new AppConnector(ask.port, ask.chosen, this.deps.ports, ask.address)
    let ended = false
    let remote: WebSocket | undefined
    let mux: PreviewMux | undefined
    const end = (reason: string) => {
      if (ended) return
      ended = true
      this.open.delete(stop)
      mux?.end(reason)
      app.close()
      remote?.terminate()
    }
    const stop = () => end('the machine ended the preview')
    // Counted while the address is asked, so a burst of asks cannot pass the limit.
    this.open.add(stop)
    try {
      await app.allowed()
      const url = await this.deps.endpoint()
      if (ended) return { ok: false, error: 'The machine lost its connection to the server.' }
      const socket = new WebSocket(url, {
        headers: { authorization: `Bearer ${ask.ticket}` },
        maxPayload: PREVIEW_MAX_HEAD_BYTES + PREVIEW_FRAME_HEADER_BYTES,
        perMessageDeflate: false,
        handshakeTimeout: DIAL_TIMEOUT_MS,
        followRedirects: false,
      })
      remote = socket
      const tunnel = new PreviewMux({
        socket: {
          send: (frame) => {
            if (socket.readyState !== WebSocket.OPEN) return false
            socket.send(frame, { binary: true, compress: false })
            return true
          },
          bufferedAmount: () => socket.bufferedAmount,
          onceDrained: (resume) => {
            const before = socket.bufferedAmount
            const look = () => {
              if (ended) return
              if (socket.bufferedAmount < before || socket.bufferedAmount === 0) resume()
              else setTimeout(look, DRAIN_POLL_MS)
            }
            setTimeout(look, DRAIN_POLL_MS)
          },
        },
        onOpen: (open, attach) =>
          open.kind === 'http' ? serveHttp(open, app, attach) : serveWebSocket(open, app, attach),
        onBroken: (reason) => {
          log.warn('a preview tunnel ended: the server sent what it may not', { reason })
          end(reason)
        },
      })
      mux = tunnel
      socket.on('message', (data: RawData, binary: boolean) => {
        if (!binary) return end('a text frame')
        tunnel.receive(
          Array.isArray(data)
            ? Buffer.concat(data)
            : data instanceof ArrayBuffer
              ? new Uint8Array(data)
              : data,
        )
      })
      return await new Promise<PreviewConnectAnswer>((resolve) => {
        const fail = () => {
          end('the preview socket closed')
          resolve({ ok: false, error: 'The machine could not open the preview connection.' })
        }
        socket.on('error', (error) => {
          log.debug('a preview socket failed', { error: error.message })
          fail()
        })
        socket.on('close', fail)
        socket.once('open', () => resolve({ ok: true }))
      })
    } catch (error) {
      end('failed')
      if (error instanceof AppFailure) return { ok: false, error: error.message }
      log.debug('a preview could not be opened', { err: error })
      return { ok: false, error: 'The machine could not open the preview connection.' }
    }
  }

  stopAll(): void {
    for (const stop of [...this.open]) stop()
  }
}
