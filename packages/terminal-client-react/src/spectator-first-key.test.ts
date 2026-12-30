// @vitest-environment happy-dom

import { type ConnectionState, SocketHub } from '@podium/client-core/socket-transport'
import { asSessionId } from '@podium/model'
import { mountSession } from '@podium/terminal-client'
import { describe, expect, it } from 'vitest'

// happy-dom has no ResizeObserver; the mounted view needs one to construct.
function withResizeObserver(): void {
  if (!('ResizeObserver' in globalThis)) {
    ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  }
}

/**
 * The failing page of POD-9256 on the real hub: a phone reloads a shell another
 * browser controls and types at once.
 */
describe('the first key of a spectator (POD-9256)', () => {
  it('reaches the server behind the claim and leaves the terminal reachable', () => {
    withResizeObserver()
    const sent: Array<Record<string, unknown>> = []
    const socket = {
      onopen: null as ((ev: unknown) => void) | null,
      onmessage: null as ((ev: { data: unknown }) => void) | null,
      onclose: null as ((ev: unknown) => void) | null,
      onerror: null as ((ev: unknown) => void) | null,
      send: (data: string) => {
        sent.push(JSON.parse(data) as Record<string, unknown>)
      },
      close: () => {},
    }
    const receive = (msg: Record<string, unknown>) =>
      socket.onmessage?.({ data: JSON.stringify(msg) })
    const hub = new SocketHub({ url: 'ws://mount.test', makeSocket: () => socket })
    hub.connect()
    socket.onopen?.({})
    receive({ type: 'welcome', kindTokens: {}, clientId: 'phone' })
    const sessionId = asSessionId('shell')
    const states: ConnectionState[] = []
    const mounted = mountSession(document.createElement('div'), {
      hub,
      sessionId,
      active: true,
      crop: 'scroll',
      onState: (state) => states.push(state),
    })
    const geometry = { cols: 65, rows: 40 }
    receive({ type: 'attached', sessionId, controllerId: 'desk', geometry, epoch: 1 })
    expect(states.at(-1)?.role).toBe('spectator')

    mounted.sendInput('ls\r')
    const claimAt = sent.findIndex((m) => m.type === 'viewportRequest' && m.claimControl === true)
    const inputAt = sent.findIndex((m) => m.type === 'input')
    expect(claimAt).toBeGreaterThan(-1)
    expect(inputAt).toBeGreaterThan(claimAt)

    receive({ type: 'controllerChanged', sessionId, controllerId: 'phone', geometry })
    expect(states.at(-1)).toMatchObject({ role: 'controller', outcome: null })
    mounted.dispose()
    hub.dispose()
  })
})
