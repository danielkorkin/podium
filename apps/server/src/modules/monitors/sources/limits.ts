/**
 * PLAN LIMITS AND MACHINES (POD-160). Nothing says "this happened" for any of them, so each monitor
 * has one job (`limits-job.ts`) that looks at what is saved and remembers what is going on now: a
 * {@link LimitsState}. This file is what needs no reads: the state, how one look changes it, and
 * the first look's schedule. A machine's disk and memory are asked for by a job of their own.
 *
 * AN EPISODE is a plan that is used up, a machine that is offline, a disk that is full. It opens
 * once and closes once, and those two moments are the occurrences. What is not known (a machine
 * that does not answer, a sign-in that cannot be read) changes nothing.
 */
import { z } from 'zod'
import type { JobKindRef } from '../../jobs/kinds'
import { scheduleJob } from '../../jobs/schedule'
import type { MonitorSource } from '../occurrence'

const Episode = z.object({
  /** When it was first seen. */
  since: z.number(),
  /** When it ends by itself: a plan's reset. */
  until: z.number().optional(),
  /** It lasted long enough to count. */
  open: z.boolean(),
})
export type Episode = z.infer<typeof Episode>

/** The episodes going on, by subject. Absent on a monitor's first look. */
export const LimitsState = z.record(z.string(), Episode)
export type LimitsState = z.infer<typeof LimitsState>

export const LIMITS_JOB: JobKindRef<LimitsState | undefined> = {
  kind: 'monitors.limits',
  lane: 'worker',
  payload: LimitsState.optional(),
}

/** What a machine last said of its disk and memory, in percent used. Absent: it did not say. */
export const MachineLevels = z.object({
  at: z.number(),
  disk: z.number().optional(),
  memory: z.number().optional(),
})
export type MachineLevels = z.infer<typeof MachineLevels>

/**
 * Asks one machine, whose id is the key, for every monitor that watches it: the row then holds the
 * answer, where they all read it. Without a payload the question is still to be asked.
 */
export const MACHINE_LEVELS_JOB: JobKindRef<MachineLevels | undefined> = {
  kind: 'monitors.machine-levels',
  lane: 'worker',
  payload: MachineLevels.optional(),
}

/** Reset times are whole minutes, and move by seconds from one reading to the next. */
export const RESET_MARGIN_MS = 60_000

/**
 * What a look found of one subject. `unknown`: no answer, or in between. `paused`: it is at rest on
 * purpose, so what had not lasted long enough yet starts over.
 */
export interface Look {
  readonly now: 'on' | 'off' | 'unknown' | 'paused'
  /** When it was so, if not at the look itself. */
  readonly at?: number | undefined
  readonly until?: number | undefined
}

export interface Turn {
  readonly subject: string
  readonly what: 'opened' | 'closed'
  readonly episode: Episode
}

/**
 * One look, applied. A subject missing from `looks` is gone and is forgotten without a word.
 *
 * `graceMs`: how long it must last before it opens. `silentStart`: what is already so on the first
 * look is not told (a machine that is offline when the monitor is added); without it, it is.
 */
export function applyLooks(
  before: LimitsState | undefined,
  looks: ReadonlyMap<string, Look>,
  rule: { readonly at: number; readonly graceMs?: number; readonly silentStart?: boolean },
): { readonly state: LimitsState; readonly turns: readonly Turn[] } {
  const { at, graceMs = 0, silentStart = false } = rule
  const state: Record<string, Episode> = {}
  const turns: Turn[] = []
  for (const [subject, look] of looks) {
    let was = before?.[subject]
    const until = was?.until ?? Number.POSITIVE_INFINITY
    // Right after a reset time it can still be early, whatever a reading says.
    const ended = at >= until ? at >= until + RESET_MARGIN_MS : look.now === 'off'
    if (was && ended) {
      if (was.open) turns.push({ subject, what: 'closed', episode: was })
      was = undefined
    }
    if (!was && look.now !== 'on') continue
    const ends =
      look.now === 'on' && look.until !== undefined
        ? Math.max(look.until, was?.until ?? 0)
        : was?.until
    if (look.now === 'paused' && !was?.open) continue
    const seenAt = look.at ?? at
    const since = was?.since ?? seenAt
    const silent = !before && silentStart
    const lasted = look.now === 'on' && seenAt - since >= graceMs
    const open = was?.open === true || silent || lasted
    const episode: Episode = { since, open, ...(ends === undefined ? {} : { until: ends }) }
    state[subject] = episode
    if (open && !was?.open && !silent) turns.push({ subject, what: 'opened', episode })
  }
  return { state, turns }
}

export const limitsSource: MonitorSource = {
  family: 'limits',
  started: async (store, monitor) => {
    // A job that is there keeps what it remembers. One that was given up starts afresh.
    const job = await store.database.jobs.get(store.workspaceId, LIMITS_JOB.kind, monitor.id)
    if (job && job.parkedAt === null) return
    await scheduleJob(store.database, LIMITS_JOB, {
      workspaceId: store.workspaceId,
      key: monitor.id,
      payload: undefined,
    })
  },
}
