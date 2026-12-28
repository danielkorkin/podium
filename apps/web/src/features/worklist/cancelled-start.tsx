/**
 * A CANCELLED START GIVES ITS TEXT BACK (POD-59).
 *
 * The New task box empties once its start is queued. While my written rules
 * choose the agent that start can still be cancelled, and the usual reason is
 * to pick another agent for the same words. So the box keeps what it sent, on
 * this device, until the start's record ends: a cancel puts the text, project
 * and attachments back (the server hands a discarded draft's uploads back too).
 */
import { useCommands, useDeviceState, useUiValue } from '@podium/client-core/react'
import {
  FIRST_TASK_ACTIVATION_DRAFT_KEY,
  NEW_TASK_SENT_KEY,
  type UiState,
} from '@podium/client-core/ui-state'
import { observer } from 'mobx-react-lite'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { useRuntimeUiValue } from '@/app/model-inputs'
import { useWorklistPool } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import {
  type FirstTaskDraft,
  persistFirstTaskDraft,
  readFirstTaskDraft,
  serializeFirstTaskDraft,
  withoutCreateReservation,
} from '@/features/setup/first-task-draft'
import { openNewTaskOverlay } from './new-task-overlay'

type Ui = Pick<UiState, 'get' | 'set'>
interface SentTask {
  draft: FirstTaskDraft
  /** Cancelled while the box held newer text: it waits for the box to be free. */
  cancelled: boolean
}
/** Several starts may be choosing at once; a record that never ends must not pile up text. */
const KEPT = 5

function readSent(raw: string | null): SentTask[] {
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
  readSent(ui.get(NEW_TASK_SENT_KEY)).filter(
    (row) => row.draft.createSessionId !== draft.createSessionId,
  )

export function keepSentTask(ui: Ui, draft: FirstTaskDraft): void {
  writeSent(ui, [...others(ui, draft), { draft, cancelled: false }])
}

/** Nothing the person is still writing: empty, or a start already on its way. */
export function boxIsFree(box: FirstTaskDraft): boolean {
  if (box.launchError || box.pendingIssueId) return false
  return box.launchKind !== '' || (!box.title.trim() && box.attachments.length === 0)
}

/** The newest cancelled text that is still waiting for the box, now taken out. */
export function takeCancelledTask(ui: Ui): FirstTaskDraft | undefined {
  const waiting = readSent(ui.get(NEW_TASK_SENT_KEY)).findLast((row) => row.cancelled)
  if (!waiting) return undefined
  writeSent(ui, others(ui, waiting.draft))
  return withoutCreateReservation(waiting.draft)
}

/** Watches the starts this device sent, until each one ends. Mounted once, by the shell. */
export const CancelledStarts = observer(function CancelledStarts(): null {
  const ui = useDeviceState()
  const pool = useWorklistPool()
  const raw = useRuntimeUiValue(NEW_TASK_SENT_KEY)
  const selectedIssueId = useUiValue('selectedIssueId')
  const setSelectedIssueId = useUiValue('setSelectedIssueId')
  const setPane = useUiValue('setPane')
  const setView = useUiValue('setView')
  const commands = useCommands<Trpc>().sessions
  const ended = readSent(raw).find(({ draft, cancelled }) => {
    if (cancelled || !draft.createSessionId) return false
    const launch = pool?.sessionObject(draft.createSessionId).launch
    return launch !== undefined && !launch.inFlight
  })?.draft
  const sessionId = ended?.createSessionId
  const cancelled = !!sessionId && pool?.sessionObject(sessionId).launch?.status === 'cancelled'

  // biome-ignore lint/correctness/useExhaustiveDependencies: once per ended start; the rest is read as it is then.
  useEffect(() => {
    if (!ended || !sessionId) return
    if (!cancelled) {
      writeSent(ui, others(ui, ended))
      return
    }
    const box = readFirstTaskDraft(ui.get(FIRST_TASK_ACTIVATION_DRAFT_KEY))
    const free = boxIsFree(box)
    const shown = selectedIssueId === ended.createIssueId
    if (free) {
      persistFirstTaskDraft(ui, withoutCreateReservation(ended))
      writeSent(ui, others(ui, ended))
    } else {
      writeSent(ui, [...others(ui, ended), { draft: ended, cancelled: true }])
    }
    // Nothing started: its placeholder goes, and the box is back where it stood.
    void commands.killSession(sessionId)
    if (shown) {
      setPane('A', null)
      setSelectedIssueId(null)
    }
    if (free && shown) {
      setView('workspace')
      openNewTaskOverlay({ view: 'workspace', selectedIssueId: null, returnFocus: null })
    } else {
      toast(
        free
          ? 'Start cancelled. Its text is back in New task.'
          : 'Start cancelled. New task has newer text, so the cancelled text comes back after you start or clear that.',
      )
    }
  }, [sessionId, cancelled])
  return null
})
