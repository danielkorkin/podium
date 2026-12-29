/**
 * WHAT BECAME OF A REBASE THAT STOPPED ON A CONFLICT. Its record ended `failed`, and nothing
 * tells the server when an agent, or a person in a terminal, finished or aborted the rebase. So
 * the git state probe asks git with everything else it reads (at the end of a turn, on a commit,
 * when the parent moves), and the answer is written on the record.
 *
 * IT IS GIT'S WORD, NEVER THE AGENT'S. `finished` is final. `aborted` and `stopped` are asked
 * again, since the rebase may be started once more.
 *
 * `leftBy`: the session the conflict was handed to ended a turn with the rebase still stopped.
 * Said only at the end of that session's own turn, and not while a message to it still waits:
 * the turn may have been one from before the hand-over.
 */
import type { IssueId, SessionMeta } from '@podium/model'
import {
  type ConflictNow,
  conflictHandedOver,
  conflictNow,
  endedOnConflict,
} from '@podium/protocol/command-status'
import type { WriteScope } from '@podium/sync'
import type { SessionStore } from '../../store'
import type { EffectRow } from '../../store/effects'

/** What the probe is asked. */
export interface AskedConflict {
  /** The commit the rebase was putting the branch onto; absent on an older record. */
  readonly onto?: string
}

/** The records of an issue looked through for a conflict. */
const RECORDS_LOOKED_AT = 50

/** The issue's records of a conflict not known to be over, newest first. */
async function openConflicts(
  store: Pick<SessionStore, 'effects'>,
  issueId: IssueId,
): Promise<EffectRow[]> {
  return (
    await store.effects.listCommandRecords(
      { target: { kind: 'issue', id: issueId } },
      RECORDS_LOOKED_AT,
    )
  ).filter((record) => endedOnConflict(record) && conflictNow(record.result)?.state !== 'finished')
}

/** The question for the probe of an issue whose rebase stopped, or nothing to ask. */
export async function conflictToAsk(
  store: Pick<SessionStore, 'effects'>,
  issueId: IssueId,
): Promise<AskedConflict | undefined> {
  const newest = (await openConflicts(store, issueId))[0]
  if (!newest) return undefined
  const onto = (newest.result as { conflict?: { onto?: unknown } } | null | undefined)?.conflict
    ?.onto
  return typeof onto === 'string' ? { onto } : {}
}

type Commit = <T>(write: (scope: WriteScope) => Promise<T>) => Promise<T>

/**
 * Save git's answer on every open conflict of the issue: a worktree has one rebase at a time, and
 * a rebase and a merge can both have stopped on it. A record that moved meanwhile is left to the
 * next probe.
 */
export async function saveReportedConflict(
  store: Pick<SessionStore, 'effects' | 'messages'>,
  commit: Commit,
  issueId: IssueId,
  state: ConflictNow['state'],
  turnOf: SessionMeta | undefined,
  now: string,
): Promise<void> {
  const left =
    state === 'stopped' &&
    turnOf !== undefined &&
    (await store.messages.countPending({ kind: 'session', id: turnOf.sessionId })) === 0
      ? turnOf.sessionId
      : undefined
  for (const record of await openConflicts(store, issueId)) {
    const held = conflictNow(record.result)
    const holder = conflictHandedOver(record.result)?.sessionId
    const leftBy =
      state !== 'stopped' || holder === undefined
        ? undefined
        : left === holder || held?.leftBy === holder
          ? holder
          : undefined
    if (held?.state === state && held.leftBy === leftBy) continue
    // Still stopped is what the record says already.
    if (held === undefined && state === 'stopped' && leftBy === undefined) continue
    const next: ConflictNow = {
      state,
      at: held?.state === state ? held.at : now,
      ...(leftBy === undefined ? {} : { leftBy }),
    }
    await commit(
      async (scope) =>
        await store.effects.amendFailed(
          scope,
          record.id,
          record.revision,
          { ...(record.result as object | undefined), conflictNow: next },
          Date.parse(now),
        ),
    )
  }
}
