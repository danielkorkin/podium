/**
 * WHAT NEW TASK SENT, kept on this device until its start ends (POD-59, POD-62).
 *
 * New Task empties once its start is queued. While written agent rules choose the agent, that
 * start can still be cancelled, and the usual reason is to pick another agent for the same words.
 */
import {
  type FirstTaskDraft,
  persistFirstTaskDraft,
  readFirstTaskDraft,
  serializeFirstTaskDraft,
  withoutCreateReservation,
} from './first-task-draft'
import { FIRST_TASK_ACTIVATION_DRAFT_KEY, NEW_TASK_SENT_KEY, type UiState } from './ui-state'

type Ui = Pick<UiState, 'get' | 'set'>
export interface SentTask {
  draft: FirstTaskDraft
  /** Cancelled while New Task held newer text: it waits for that to be started or cleared. */
  cancelled: boolean
}
/** Several starts may be choosing at once; a record that never ends must not pile up text. */
const KEPT = 5

export function readSentTasks(raw: string | null): SentTask[] {
  try {
    const rows: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(rows)) return []
    return rows.flatMap((row: { draft?: unknown; cancelled?: unknown } | null) => {
      if (typeof row?.draft !== 'string') return []
      const draft = readFirstTaskDraft(row.draft)
      return draft.createSessionId ? [{ draft, cancelled: row.cancelled === true }] : []
    })
  } catch {
    return []
  }
}

function writeSent(ui: Ui, sent: readonly SentTask[]): void {
  const rows = sent.slice(-KEPT).map(({ draft, cancelled }) => ({
    draft: serializeFirstTaskDraft(draft),
    cancelled,
  }))
  ui.set(NEW_TASK_SENT_KEY, rows.length ? JSON.stringify(rows) : null)
}

const others = (ui: Ui, draft: FirstTaskDraft): SentTask[] =>
  readSentTasks(ui.get(NEW_TASK_SENT_KEY)).filter(
    (row) => row.draft.createSessionId !== draft.createSessionId,
  )

export function keepSentTask(ui: Ui, draft: FirstTaskDraft): void {
  writeSent(ui, [...others(ui, draft), { draft, cancelled: false }])
}

/** Nothing the person is still writing: empty, or a start already on its way. */
function newTaskIsFree(draft: FirstTaskDraft): boolean {
  if (draft.launchError || draft.pendingIssueId) return false
  return draft.launchKind !== '' || (!draft.title.trim() && draft.attachments.length === 0)
}

/** A sent start ended. Cancelled, its text goes back into New Task, never over newer text; true
 *  when it did. */
export function endSentTask(ui: Ui, sent: FirstTaskDraft, cancelled: boolean): boolean {
  if (!cancelled) {
    writeSent(ui, others(ui, sent))
    return false
  }
  writeSent(ui, [...others(ui, sent), { draft: sent, cancelled: true }])
  return restoreCancelledTask(ui)
}

/** Puts the newest cancelled text that is still waiting back into New Task, if that is free.
 *  True when it did. */
export function restoreCancelledTask(ui: Ui): boolean {
  if (!newTaskIsFree(readFirstTaskDraft(ui.get(FIRST_TASK_ACTIVATION_DRAFT_KEY)))) return false
  const waiting = readSentTasks(ui.get(NEW_TASK_SENT_KEY)).findLast((row) => row.cancelled)
  if (!waiting) return false
  persistFirstTaskDraft(ui, withoutCreateReservation(waiting.draft))
  writeSent(ui, others(ui, waiting.draft))
  return true
}
