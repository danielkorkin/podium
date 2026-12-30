/**
 * WHAT TELLS A STUCK OVERSEER TO GO ON REACHES ITS TERMINAL (POD-247): the server's watch, queue and
 * inbox with the machine's real delivery queue, which decides what is typed into a turn that failed
 * and what an interrupt takes back. Here and not in the server, which may not drive an agent.
 */

import { AWAY_SENDER } from '@podium/commands'
import {
  type AgentSessionHandle,
  erroredTerminalTakesRow,
  withDeliveryQueue,
} from '@podium/harness/driver/host'
import { type AgentRuntimeState, SESSION_INTERRUPT_KIND } from '@podium/model'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { disposeAwayFixtures, permission, state } from '../../server/src/test-support/away-fixture'
import { reportToServer } from '../../server/src/test-support/machine-reports'
import { FAILED, looks, supervised } from '../../server/src/test-support/overseer-fixture'
import {
  deliverBody,
  deliveredText,
  endDeliver,
  endRetract,
  retractBody,
} from '../../server/src/test-support/session-deliver'

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await disposeAwayFixtures()
})

/**
 * The overseer's terminal on its machine: the real delivery queue with the real rule for a turn
 * that failed, over an agent that works once something is typed. It reports its own state; no test
 * sets it.
 */
function terminalOf(f: Awaited<ReturnType<typeof supervised>>) {
  const sessionId = f.overseer
  const { inbox, residency } = f.reg.live.sessions
  const typed: string[] = []
  let now: AgentRuntimeState = state('working', new Date().toISOString())
  const becomes = async (
    phase: AgentRuntimeState['phase'],
    more: Partial<AgentRuntimeState> = {},
  ) => {
    now = { ...state(phase, new Date().toISOString()), ...more }
    await reportToServer(f.reg, f.machineId, 'sessionAgentState', { sessionId, state: now })
  }
  const interrupt = async () => {
    // Claude marks the interrupt in its transcript before its prompt is free.
    await residency.withSession(sessionId, 'runtime.transcript', async () => {
      await inbox.onTranscriptDelta(sessionId, [
        { event: 'interrupt', ts: new Date(Date.now() + 1).toISOString() },
      ])
    })
    // What the mark takes back is gone before the prompt is free, as seen live.
    await vi.waitFor(async () =>
      expect(
        await f.store.machineCommands.openAllOfKindInPartition(
          `session:${sessionId}`,
          'session.retract',
        ),
      ).toEqual([]),
    )
    await becomes('idle')
  }
  const handle = withDeliveryQueue(
    {
      send: async ({ text }: { text: string }) => {
        typed.push(text)
        await becomes('working')
        return {
          outcome: 'accepted',
          turnEpoch: 1,
          deliveredAs: 'when-ready',
          provenBy: 'protocol-ack',
          at: new Date().toISOString(),
        }
      },
      interrupt,
      state: async () => now,
      lease: { state: async () => null },
    } as unknown as AgentSessionHandle,
    (event) => {
      if (event.t === 'delivery')
        void residency.withSession(sessionId, 'runtime.delivery', async () => {
          await inbox.deliveryOutcome(sessionId, event)
        })
    },
    undefined,
    undefined,
    undefined,
    undefined,
    erroredTerminalTakesRow,
  )
  f.machine.takes = (message) => {
    if (message.type !== 'machineCommand') return
    if ((message.body as { sessionId?: string }).sessionId !== sessionId) return
    void (async () => {
      if (message.kind === 'session.deliver') {
        const { rowId, origin, delivery } = deliverBody(message)
        const text = await deliveredText(f.reg, f.machineId, message.id)
        await handle.send({ rowId, text: text ?? '' }, { origin, delivery } as never)
        await endDeliver(f.reg, f.machineId, message)
      } else if (message.kind === 'session.retract') {
        const { rowId } = retractBody(message)
        const taken = await handle.cancelDelivery?.(rowId)
        const withdrawn = taken !== undefined && 'ok' in taken
        await endRetract(f.reg, f.machineId, message, { withdrawn })
      } else if (message.kind === SESSION_INTERRUPT_KIND) {
        await interrupt()
        await f.interrupted()
      }
    })()
  }
  return { typed, becomes }
}

describe('what tells a stuck overseer to go on, on its machine', () => {
  it('is typed after the interrupt, with what the interrupt took', async () => {
    const f = await supervised()
    const terminal = terminalOf(f)
    await f.ask(f.overseer, 'ixn_dialog', permission('ls'), 'keystroke-emulated')
    await terminal.becomes('needs_user')
    // Waits behind the dialog, and is what the interrupt's mark takes back.
    await f.prefer('away.instructions', 'Billing first.')
    await f.says('Look at the docs')
    await vi.waitFor(async () => {
      const [row] = await f.store.sync.listQueuedMessages(f.overseer)
      expect(row?.attempts).toBeGreaterThan(0)
    })
    await looks(f)
    expect(await f.rescues()).toEqual([])
    await vi.waitFor(async () => expect(await f.interrupts()).toEqual([]))
    expect(terminal.typed).toEqual([])
    const [words] = (await f.log()).filter((entry) => entry.kind === 'asked')
    expect(words).toMatchObject({ body: 'Look at the docs', state: 'open' })

    await looks(f)
    await vi.waitFor(() => expect(terminal.typed).toHaveLength(1))
    await terminal.becomes('idle')
    await vi.waitFor(() => expect(terminal.typed).toHaveLength(2))
    // Both in one look: which comes first does not matter.
    expect(terminal.typed.filter((text) => text.includes('You could not go on'))).toHaveLength(1)
    await looks(f)
    expect(await f.trouble()).toBeUndefined()
    expect(await f.run()).toMatchObject({ starts: 1 })
    expect(await f.rescues()).toHaveLength(1)
    expect(await f.notices()).toEqual([])
    // It has them now, once.
    expect(await f.store.overseer.entriesByIds([words?.id ?? ''])).toMatchObject([
      { state: 'cleared' },
    ])
    expect(terminal.typed.filter((text) => text.includes('Look at the docs'))).toHaveLength(1)
  })

  it('is typed into a failed turn at once, and what waited flows after it', async () => {
    const f = await supervised()
    const terminal = terminalOf(f)
    await terminal.becomes('errored', FAILED)
    await f.reg.services.messages.send(
      f.reg.services.away.writer,
      { kind: 'system', name: AWAY_SENDER },
      {
        to: { kind: 'session', id: f.overseer },
        kind: 'message',
        body: 'A notice',
        lifecycle: 'wait',
      },
    )
    await looks(f)
    expect(await f.interrupts()).toEqual([])
    await vi.waitFor(() => expect(terminal.typed).toHaveLength(1))
    expect(terminal.typed[0]).toContain('its last turn failed')
    await terminal.becomes('idle')
    await vi.waitFor(() => expect(terminal.typed).toHaveLength(2))
    expect(terminal.typed[1]).toContain('A notice')
    await looks(f)
    expect(await f.trouble()).toBeUndefined()
    expect(await f.run()).toMatchObject({ starts: 1 })
  })
})
