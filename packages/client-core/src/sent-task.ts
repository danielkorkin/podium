/**
 * A START THAT DID NOT RUN GIVES ITS TEXT BACK (POD-59, POD-62, POD-68).
 *
 * The New task box empties once its start is queued, and the start can still be
 * cancelled, or fail, long after. The feed never carries the prompt, so the box
 * keeps what it sent on this device until the start ends. Then the text, project
 * and attachments go back into the box, never over newer text: those wait here
 * until the box is free.
 */
import {
  type FirstTaskDraft,
  persistFirstTaskDraft,
  readFirstTaskDraft,
  serializeFirstTaskDraft,
  withoutCreateReservation,
} from './first-task-draft'
import { FIRST_TASK_ACTIVATION_DRAFT_KEY, NEW_TASK_SENT_KEY, type UiState } from './ui-state'

type AttachmentRefs = NonNullable<FirstTaskDraft['attachments'][number]['ref']>[]
type Ui = Pick<UiState, 'get' | 'set'>

export interface SentTask {
  draft: FirstTaskDraft
  /** It did not run and the box held newer text: it waits for the box to be free. */
  waiting: boolean
  /** Why it failed; empty for a cancel. */
  error: string
}

/** Starts can wait for hours on an offline machine; one that never ends must not pile up text. */
const KEPT = 20
/** Image previews are large and only decorate a chip: the newest few keep theirs. */
const WITH_PREVIEWS = 5

export function readSentTasks(raw: string | null): SentTask[] {
  try {
    const rows: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(rows)) return []
    return rows.flatMap((row: { draft?: unknown; waiting?: unknown; error?: unknown } | null) => {
      if (typeof row?.draft !== 'string') return []
      const draft = readFirstTaskDraft(row.draft)
      if (!draft.createSessionId) return []
      return [
        {
          draft,
          waiting: row.waiting === true,
          error: typeof row.error === 'string' ? row.error : '',
        },
      ]
    })
  } catch {
    return []
  }
}

function writeSent(ui: Ui, sent: readonly SentTask[]): void {
  const kept = sent.slice(-KEPT)
  const rows = kept.map(({ draft, waiting, error }, index) => ({
    draft: serializeFirstTaskDraft(
      index >= kept.length - WITH_PREVIEWS
        ? draft
        : {
            ...draft,
            attachments: draft.attachments.map((file) =>
              file.previewUri.startsWith('data:') ? { ...file, previewUri: '' } : file,
            ),
          },
    ),
    waiting,
    error,
  }))
  ui.set(NEW_TASK_SENT_KEY, rows.length ? JSON.stringify(rows) : null)
}

const others = (ui: Ui, sessionId: string): SentTask[] =>
  readSentTasks(ui.get(NEW_TASK_SENT_KEY)).filter((row) => row.draft.createSessionId !== sessionId)

const boxOf = (ui: Ui): FirstTaskDraft =>
  readFirstTaskDraft(ui.get(FIRST_TASK_ACTIVATION_DRAFT_KEY))

/** The draft as the box shows it again: a new start gets its own ids. */
const returned = ({ draft, error }: Pick<SentTask, 'draft' | 'error'>): FirstTaskDraft => ({
  ...withoutCreateReservation(draft),
  returnedFrom: error ? draft.createSessionId : '',
  launchError: error,
})

export function keepSentTask(ui: Ui, draft: FirstTaskDraft): void {
  writeSent(ui, [...others(ui, draft.createSessionId), { draft, waiting: false, error: '' }])
}

/** The start ran, or its text is still in the box: nothing to give back. */
export function dropSentTask(ui: Ui, sessionId: string): void {
  writeSent(ui, others(ui, sessionId))
}

/** Nothing the person is still writing: empty, or a start already on its way. */
function boxIsFree(box: FirstTaskDraft): boolean {
  if (box.launchError || box.pendingIssueId) return false
  return box.launchKind !== '' || (!box.title.trim() && box.attachments.length === 0)
}

/** Put a start's text back: true when it is in the box, false when it waits for newer text. */
export function giveBackSentTask(ui: Ui, draft: FirstTaskDraft, error = ''): boolean {
  const free = boxIsFree(boxOf(ui))
  if (free) {
    persistFirstTaskDraft(ui, returned({ draft, error }))
    dropSentTask(ui, draft.createSessionId)
  } else {
    writeSent(ui, [...others(ui, draft.createSessionId), { draft, waiting: true, error }])
  }
  return free
}

/** Puts the newest text that is still waiting into the box, if that is free. True when it did. */
export function restoreWaitingTask(ui: Ui): boolean {
  const waiting = readSentTasks(ui.get(NEW_TASK_SENT_KEY)).findLast((row) => row.waiting)
  return !!waiting && boxIsFree(boxOf(ui)) && giveBackSentTask(ui, waiting.draft, waiting.error)
}

/** Whether this device still holds the text of the failed start `sessionId`. */
export function holdsReturnedTask(
  boxRaw: string | null,
  sentRaw: string | null,
  sessionId: string,
): boolean {
  return (
    readFirstTaskDraft(boxRaw).returnedFrom === sessionId ||
    readSentTasks(sentRaw).some((row) => row.waiting && row.draft.createSessionId === sessionId)
  )
}

/** Bring the failed start's text into the box; false when the box holds newer text. */
export function openReturnedTask(ui: Ui, sessionId: string): boolean {
  const box = boxOf(ui)
  if (box.returnedFrom === sessionId) return true
  const row = readSentTasks(ui.get(NEW_TASK_SENT_KEY)).find(
    (sent) => sent.waiting && sent.draft.createSessionId === sessionId,
  )
  if (!row || !boxIsFree(box)) return false
  return giveBackSentTask(ui, row.draft, row.error)
}

/**
 * The failed start's own text, for a retry that starts it again from its session.
 * Once the box's copy was edited (an edit clears its error) it is the person's new text,
 * which such a retry must not send.
 */
export function unchangedReturnedTask(ui: Ui, sessionId: string): FirstTaskDraft | undefined {
  const box = boxOf(ui)
  if (box.returnedFrom === sessionId && box.launchError) return box
  return readSentTasks(ui.get(NEW_TASK_SENT_KEY)).find(
    (row) => row.waiting && row.draft.createSessionId === sessionId,
  )?.draft
}

/** The files a returned task carries, as a start names them. */
export function returnedTaskFiles(task: Pick<FirstTaskDraft, 'attachments'>): AttachmentRefs {
  return task.attachments.flatMap((file) => file.ref ?? [])
}

/** That retry is on its way under new ids: its text leaves the box and is kept for its end. */
export function resendReturnedTask(
  ui: Ui,
  sessionId: string,
  started: Pick<FirstTaskDraft, 'createSessionId' | 'createIssueId'>,
): void {
  const task = unchangedReturnedTask(ui, sessionId)
  if (!task) return
  if (boxOf(ui).returnedFrom === sessionId) ui.set(FIRST_TASK_ACTIVATION_DRAFT_KEY, null)
  dropSentTask(ui, sessionId)
  keepSentTask(ui, {
    ...withoutCreateReservation(task),
    ...started,
    launchKind: 'draft',
    returnedFrom: '',
  })
}
