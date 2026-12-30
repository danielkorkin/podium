/**
 * THE ONE PUSH OF AWAY MODE (POD-163): something is blocked on the person. What is held never pushes.
 *
 * The push is an inbox notice (`overseer-blocked`), open while anything of the open run is blocked,
 * and sent by the notices path under the person's switch. AT MOST ONE EVERY {@link PUSH_GAP_MS}:
 * after a push the job of that person stays, due when the gap ends, and remembers what it told.
 * Whatever became blocked in between is one notice then; nothing new, and the job ends. Both sides
 * read and write in a write transaction of the workspace, so an item is never missed between them.
 */
import type { UserId } from '@podium/model'
import { z } from 'zod'
import type { SessionStore } from '../../store'
import type { OverseerEntryRow } from '../../store/overseer'
import type { JobKindRef } from '../jobs/kinds'
import { scheduleJob } from '../jobs/schedule'
import { NoticeService } from '../notices/emit'

export const PUSH_GAP_MS = 15 * 60_000
/** Bounds the payload (16 KiB); an older item is then told once more. */
const TOLD_KEPT = 150
const NAMED_IN_A_NOTICE = 3

/** `undefined`: nothing was pushed lately. */
export const OverseerPush = z.object({ told: z.array(z.string()).max(TOLD_KEPT) }).optional()
export type OverseerPush = z.infer<typeof OverseerPush>

/** Keyed by the person. */
export const OVERSEER_PUSH_JOB: JobKindRef<OverseerPush> = Object.freeze({
  kind: 'overseer.push',
  lane: 'worker',
  payload: OverseerPush,
})

const noticeKey = (person: UserId): string => `overseer-blocked:${person}`

const blockedOf = async (store: SessionStore, person: UserId): Promise<OverseerEntryRow[]> => {
  const run = await store.overseer.openRun(person)
  if (run === undefined || run.handoverAskedAt !== null) return []
  return (await store.overseer.openItems(run)).filter((entry) => entry.kind === 'blocked')
}

const noticesOf = (store: SessionStore) => new NoticeService({ notices: store.notices })

/**
 * An item (`entryId`) became blocked or was settled, or the run ended. In the caller's transaction.
 * An open item's row changes only when it becomes blocked, so an open one is new.
 */
export async function blockedChanged(
  store: SessionStore,
  person: UserId,
  entryId?: string,
): Promise<void> {
  const blocked = await blockedOf(store, person)
  if (blocked.length === 0) {
    await noticesOf(store).resolveNotices(noticeKey(person))
    return
  }
  if (!blocked.some((entry) => entry.id === entryId)) return
  // One is there: it runs now, or when the gap ends, and reads the items itself.
  const job = await store.database.jobs.get(store.workspaceId, OVERSEER_PUSH_JOB.kind, person)
  if (job && job.parkedAt === null) return
  await scheduleJob(store.database, OVERSEER_PUSH_JOB, {
    workspaceId: store.workspaceId,
    key: person,
    payload: undefined,
  })
}

const firstLine = (text: string, max: number): string => {
  const line = (text.split('\n')[0] ?? '').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** What a notice says of the items it is for, newest last. */
export function blockedNotice(items: readonly OverseerEntryRow[]): { title: string; body: string } {
  const asked = (entry: OverseerEntryRow) => entry.needs ?? entry.body
  const [only] = items
  if (only && items.length === 1)
    return { title: `Needs you: ${firstLine(asked(only), 150)}`, body: only.why ?? '' }
  const named = items.slice(-NAMED_IN_A_NOTICE).map((entry) => `- ${firstLine(asked(entry), 80)}`)
  const more = items.length - named.length
  return {
    title: `${items.length} things need you`,
    body: [...named, ...(more > 0 ? [`and ${more} more`] : [])].join('\n'),
  }
}

/** One run of the job, inside its finishing transaction. */
export async function pushBlocked(
  store: SessionStore,
  person: UserId,
  before: OverseerPush,
): Promise<void> {
  const blocked = await blockedOf(store, person)
  const told = new Set(before?.told)
  // Opening the notice leads to the first item it is news of.
  const news = blocked.find((entry) => !told.has(entry.id))
  if (news === undefined) return
  const run = await store.overseer.openRun(person)
  const notices = noticesOf(store)
  // The key's open notice makes a second one a no-op: this one says what that one did, and more.
  await notices.resolveNotices(noticeKey(person))
  await notices.emitNotice({
    recipientUserId: person,
    kind: 'overseer-blocked',
    subject: { kind: 'session', id: run?.sessionId ?? '', anchor: news.id },
    ...blockedNotice(blocked),
    dedupeKey: noticeKey(person),
  })
  await scheduleJob(store.database, OVERSEER_PUSH_JOB, {
    workspaceId: store.workspaceId,
    key: person,
    payload: { told: blocked.slice(-TOLD_KEPT).map((entry) => entry.id) },
    due: { delayMs: PUSH_GAP_MS },
  })
}

// ---------------------------------------------------------------------------
// No overseer works
// ---------------------------------------------------------------------------

const unableKey = (person: UserId): string => `overseer-unable:${person}`

/** Tell a person who is away that nobody looks after their agents now, and why (POD-247): under the
 *  same switch as what is blocked on them. The newest reason replaces an older one. */
export async function noOverseerWorks(
  store: SessionStore,
  person: UserId,
  about: { readonly sessionId: string | null; readonly why: string },
): Promise<void> {
  const notices = noticesOf(store)
  await notices.resolveNotices(unableKey(person))
  await notices.emitNotice({
    recipientUserId: person,
    kind: 'overseer-blocked',
    subject: { kind: 'session', id: about.sessionId ?? '' },
    title: 'No Overseer works now',
    body: about.why,
    dedupeKey: unableKey(person),
  })
}

/** One works again, or the person is back: nothing to say any more. */
export async function overseerWorks(store: SessionStore, person: UserId): Promise<void> {
  await noticesOf(store).resolveNotices(unableKey(person))
}
