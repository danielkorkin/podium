/**
 * AWAY WITH AN OVERSEER THAT WORKS (POD-247), on real rows: the `away.watch` job is run by hand and
 * time moves by hand. Shared by the server's tests and the daemon's, which adds a real delivery queue.
 */
import { AUTO_CONTINUE_SENDER } from '@podium/commands'
import { type AgentRuntimeState, SESSION_INTERRUPT_KIND, type SessionId } from '@podium/model'
import { vi } from 'vitest'
import { overseerHoldsPushes } from '../modules/away/oversight'
import { awayStatus } from '../modules/overseer/reads'
import { sessionStopPartition } from '../modules/sessions/interrupt-request'
import { awayFixture, state } from './away-fixture'
import { reportToServer } from './machine-reports'

export const HOUR = 60 * 60_000
export const START = Date.now()
export const iso = (ms: number) => new Date(START + ms).toISOString()

/** Away with an overseer that works; `at` looks at a moment counted from the start. */
export async function supervised() {
  const f = await awayFixture()
  const mine = await f.session()
  await f.away(true)
  await f.look()
  const overseer = await f.overseer()
  const is = async (
    phase: AgentRuntimeState['phase'],
    ms = 0,
    more: Partial<AgentRuntimeState> = {},
    sessionId: SessionId = overseer,
  ) =>
    await reportToServer(f.reg, f.machineId, 'sessionAgentState', {
      sessionId,
      state: { ...state(phase, iso(ms)), ...more },
    })
  await is('working')
  /** Do something at a moment: the clock alone is moved, timers stay real. */
  const during = async <T>(ms: number, act: () => Promise<T>): Promise<T> => {
    vi.useFakeTimers({ toFake: ['Date'], now: START + ms })
    try {
      return await act()
    } finally {
      vi.useRealTimers()
    }
  }
  const at = async (ms: number) => {
    const ran = await during(ms, f.look)
    if (ran?.error) throw ran.error
  }
  return {
    ...f,
    mine,
    overseer,
    is,
    during,
    at,
    /** The run's session now, once it runs. */
    current: async () => await f.overseer(),
    says: async (text: string) => await f.submitAsPerson('overseer.write', { text }),
    holds: async () => await overseerHoldsPushes(f.store, f.me),
    presence: async () => (await awayStatus(f.store, f.me)).overseer,
    trouble: async () => (await f.known()).run?.trouble,
    /** The log's lines that no Overseer works. */
    lines: async () =>
      (await f.log()).map((entry) => entry.body).filter((body) => body.includes('No Overseer')),
    /** Every such notice there ever was is one push; these are the open ones. */
    notices: async () =>
      (await f.store.notices.listOpen(f.me, { limit: 50 })).filter(
        (one) => one.title === 'No Overseer works now',
      ),
    /** The messages that tell it to go on. */
    rescues: async (id: SessionId = overseer) =>
      (await f.store.messages.listMessagesFor({ kind: 'session', id })).filter(
        (one) => one.fromName === AUTO_CONTINUE_SENDER,
      ),
    /** Its machine reports that the interrupt is over. */
    interrupted: async (id: SessionId = overseer) => {
      for (const command of await f.store.machineCommands.openAllOfKindInPartition(
        sessionStopPartition(id),
        SESSION_INTERRUPT_KIND,
      )) {
        const { id } = command
        const epoch = await vi.waitFor(async () => {
          const row = await f.store.machineCommands.get(id)
          if (row?.epoch == null) throw new Error('the machine does not have the interrupt yet')
          return row.epoch
        })
        await reportToServer(f.reg, f.machineId, 'machineCommandResult', {
          epoch,
          id,
          state: 'succeeded',
          result: { ended: 'stopped' },
        } as never)
      }
    },
    interrupts: async (id: SessionId = overseer) =>
      await f.store.machineCommands.openAllOfKindInPartition(
        sessionStopPartition(id),
        SESSION_INTERRUPT_KIND,
      ),
    desired: async (id: SessionId = overseer) =>
      (await f.store.sessions.getSession(id))?.lifecycle?.desired,
  }
}

export const looks = async (f: Awaited<ReturnType<typeof supervised>>) => {
  const ran = await f.look()
  if (ran?.error) throw ran.error
}
/** A failed turn that may be tried again, as Claude reports an overloaded provider. */
export const FAILED = { error: { class: 'overloaded', retryable: true } }
