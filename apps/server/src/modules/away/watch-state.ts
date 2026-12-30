/**
 * WHAT THE WATCH REMEMBERS FROM LOOK TO LOOK (POD-121, POD-247): the payload of the `away.watch`
 * job, a stored row, so a restart of the server loses none of it. It holds only what no other row
 * says. Whoever has to know whether the overseer is able to work reads it here too.
 */
import { IssueIdField, SessionIdField, type UserId } from '@podium/model'
import { z } from 'zod'
import type { SessionStore } from '../../store'
import type { JobKindRef } from '../jobs/kinds'

const Report = z.object({
  /** The stop it was told about. */
  stop: z.string().max(256),
  at: z.number().int(),
  count: z.number().int(),
  repeated: z.literal(true).optional(),
})

/**
 * Why no overseer is able to work. `stuck`: Podium found it hanging at `at`, interrupted it when a
 * turn ran, and told it to go on at `toldAt`, from when it has a moment.
 * `plan`: it waits for its plan's reset. `gone`: there will be no other in this run.
 */
const Trouble = z.object({
  kind: z.enum(['stuck', 'plan', 'gone']),
  /** The session it is about; null when none could start. */
  sessionId: SessionIdField.nullable(),
  /** The end of a sentence that begins "No Overseer works now:". */
  why: z.string().max(500),
  at: z.number().int(),
  /** Of a used-up plan: the stop, and when the plan resets, once that is known. */
  stop: z.string().max(256).optional(),
  until: z.number().int().optional(),
  /** The command that ends the turn it hangs in. Only when that is over is it told to go on: the
   *  mark an interrupt leaves takes back a message that was there before it. */
  interrupt: z.string().optional(),
  /** What waited for it then: the same mark may take one of these. */
  waited: z.array(z.string()).optional(),
  toldAt: z.number().int().optional(),
  /** The message that told it, taken back once it works again without having read it. */
  told: z.string().optional(),
})
export type Trouble = z.infer<typeof Trouble>
export type TroubleKind = Trouble['kind']

const RunWatch = z.object({
  /** What follows is of this run, and nothing to another. */
  runId: z.string(),
  /** What this session was last told of the person's choices, as a digest. */
  words: z.object({ sessionId: SessionIdField, digest: z.string() }).optional(),
  trouble: Trouble.optional(),
  /** What the person wrote that this session's first message holds. */
  given: z.object({ sessionId: SessionIdField, entries: z.array(z.string()) }).optional(),
  /** What the log and the person were told of, so that neither is told again. Forgotten once an
   *  overseer has worked for a while. */
  told: z
    .object({
      logged: z.array(z.enum(['stuck', 'plan', 'gone'])),
      pushed: z.array(z.enum(['stuck', 'plan', 'gone'])),
      ableSince: z.number().int().optional(),
    })
    .optional(),
})
export type RunWatch = z.infer<typeof RunWatch>

export const AwayWatch = z.object({
  /**
   * LEGACY(remove-after: 2027-03): the overseer of a watch that was running when runs came
   * (POD-154), a session on a task of its own. It is told of stops and of the person's return as
   * before, and gets no successor; removing it leaves such a session unaware that they are back.
   */
  overseer: z
    .object({
      sessionId: SessionIdField,
      issueId: IssueIdField,
      starts: z.number().int(),
      startedAt: z.number().int(),
    })
    .optional(),
  /** Per session, the last report to the overseer. */
  reports: z.record(Report).default({}),
  /** Per prompt or offer the overseer decides: when it was told, and whether it was reminded. */
  prompts: z
    .record(z.object({ at: z.number().int(), reminded: z.literal(true).optional() }))
    .default({}),
  /** Of the open run and its overseer. */
  run: RunWatch.optional(),
})
export type AwayWatch = z.infer<typeof AwayWatch>

/** Without a payload (an imported workspace's), the look starts afresh. */
export const AWAY_WATCH_JOB: JobKindRef<AwayWatch | undefined> = Object.freeze({
  kind: 'away.watch',
  lane: 'worker',
  payload: AwayWatch.optional(),
})

/** What this person's watch remembers now. */
export async function awayWatchOf(
  store: SessionStore,
  person: UserId,
): Promise<AwayWatch | undefined> {
  const job = await store.database.jobs.get(store.workspaceId, AWAY_WATCH_JOB.kind, person)
  const known = AwayWatch.safeParse(JSON.parse(job?.payloadJson ?? 'null'))
  return known.success ? known.data : undefined
}

/** Why no overseer of this run is able to work, as the last look found. */
export async function troubleOf(
  store: SessionStore,
  person: UserId,
  runId: string,
): Promise<Trouble | undefined> {
  const run = (await awayWatchOf(store, person))?.run
  return run?.runId === runId ? run.trouble : undefined
}
