/**
 * AN AGENT'S REPEATING TIMER THAT WAKES IT ALWAYS ENDS (POD-247). It needs no approval, and nobody
 * may be looking: forgotten, it would start a turn again and again for ever. So it ends at `--until`,
 * a day ahead at most, or with the agent's task, and one last notice says so. A person's timers have
 * no such end, and the away-mode overseer's end with its run.
 *
 * A row from before this rule has no end. It gets one when it is turned on again.
 */
import { monitorDurationMs, monitorSetting } from '@podium/model'
import type { Subscription } from '../../store'
import type { Checked } from './add'

export const AGENT_TIMER_MAX_MS = 24 * 60 * 60_000

type Timer = Pick<Subscription, 'event' | 'wake' | 'once' | 'filter'>

const wakesAgainAndAgain = (monitor: Timer): boolean =>
  monitor.event === 'timer.every' && monitor.wake === true && !monitor.once

/** One of an agent's that has its end: a last notice tells of it. */
export const tellsItsEnd = (monitor: Subscription): boolean =>
  wakesAgainAndAgain(monitor) &&
  monitor.createdBySessionId !== undefined &&
  monitor.expiresAt !== undefined

/** When what an agent asked for ends: `asked`, unless it is a timer that has to end sooner. */
export function agentMonitorEnd(
  monitor: Timer,
  asked: string | undefined,
  now: number,
): Checked<string | undefined> {
  if (!wakesAgainAndAgain(monitor)) return { ok: true, value: asked }
  const bad = (message: string) => ({ ok: false, code: 'BAD_REQUEST', message }) as const
  const end = asked === undefined ? now + AGENT_TIMER_MAX_MS : Date.parse(asked)
  // `--until 24h` was counted from when the command was typed, on another clock.
  if (end > now + AGENT_TIMER_MAX_MS + 60_000)
    return bad('a repeating timer that wakes you may run for at most 24 hours: use --until 24h')
  const every = monitorDurationMs(monitorSetting(monitor, 'every') ?? '') ?? 0
  if (now + every >= end)
    return bad('the timer would end before it comes once: use --once, or a shorter --every')
  return { ok: true, value: new Date(end).toISOString() }
}
