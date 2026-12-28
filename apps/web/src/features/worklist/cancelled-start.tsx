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
import { endSentTask, readSentTasks } from '@podium/client-core/sent-task'
import { NEW_TASK_SENT_KEY } from '@podium/client-core/ui-state'
import { observer } from 'mobx-react-lite'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { useRuntimeUiValue } from '@/app/model-inputs'
import { useWorklistPool } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import { openNewTaskOverlay } from './new-task-overlay'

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
  const ended = readSentTasks(raw).find(({ draft, cancelled }) => {
    if (cancelled || !draft.createSessionId) return false
    const launch = pool?.sessionObject(draft.createSessionId).launch
    return launch !== undefined && !launch.inFlight
  })?.draft
  const sessionId = ended?.createSessionId
  const cancelled = !!sessionId && pool?.sessionObject(sessionId).launch?.status === 'cancelled'

  // biome-ignore lint/correctness/useExhaustiveDependencies: once per ended start; the rest is read as it is then.
  useEffect(() => {
    if (!ended || !sessionId) return
    const free = endSentTask(ui, ended, cancelled)
    if (!cancelled) return
    const shown = selectedIssueId === ended.createIssueId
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
