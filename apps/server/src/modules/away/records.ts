/**
 * THE OVERSEER'S RUNS AND ENTRIES AS SYNCED RECORDS (POD-154). Built from the stored rows
 * (`sync/row-records.ts`). The feed ids name the owner first and the class is `per-user-state`
 * (`feed-visibility.ts`): they reach that person's devices and nobody else's, admins included.
 */

import type { OverseerEntryWire, OverseerRunWire } from '@podium/model'
import type { LedgerWriter } from '@podium/sync'
import { changeLogCommit } from '../../store/change-log-commit'
import {
  type OverseerEntryRow,
  type OverseerFeedCapture,
  type OverseerRunRow,
  overseerOptions,
} from '../../store/overseer'

export function overseerRunWireOf(row: OverseerRunRow): OverseerRunWire {
  return {
    runId: row.id,
    ownerUserId: row.ownerUserId,
    startedAt: row.startedAt,
    ...(row.endedAt !== null ? { endedAt: row.endedAt } : {}),
    ...(row.handoverAskedAt !== null ? { handoverAskedAt: row.handoverAskedAt } : {}),
    ...(row.sessionId !== null ? { sessionId: row.sessionId } : {}),
    starts: row.starts,
    ...(row.handover !== null ? { handover: row.handover } : {}),
    ...(row.handoverSource !== null ? { handoverSource: row.handoverSource } : {}),
  }
}

export function overseerEntryWireOf(row: OverseerEntryRow): OverseerEntryWire {
  const options = overseerOptions(row)
  return {
    entryId: row.id,
    runId: row.runId,
    ownerUserId: row.ownerUserId,
    kind: row.kind,
    body: row.body,
    createdAt: row.createdAt,
    ...(row.sessionId !== null ? { sessionId: row.sessionId } : {}),
    ...(row.issueId !== null ? { issueId: row.issueId } : {}),
    ...(row.promptId !== null ? { promptId: row.promptId } : {}),
    ...(row.needs !== null ? { needs: row.needs } : {}),
    ...(row.why !== null ? { why: row.why } : {}),
    ...(options.length > 0 ? { options } : {}),
    ...(row.state !== null ? { state: row.state } : {}),
    ...(row.answer !== null ? { answer: row.answer } : {}),
    ...(row.settledAt !== null ? { settledAt: row.settledAt } : {}),
  }
}

/** The hook on the repository: every write runs as one change-log commit (POD-6920). */
export function makeOverseerFeedCapture(ledger: Pick<LedgerWriter, 'commit'>): OverseerFeedCapture {
  return changeLogCommit(ledger)
}
