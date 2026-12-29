/**
 * A START THAT DID NOT RUN GIVES ITS TEXT BACK (POD-59, POD-68): the shell's half of
 * `@podium/client-core/sent-task`.
 *
 * After a cancel the box reopens: the person just asked for it, usually to pick another
 * agent for the same words. A failure comes by itself, maybe hours later, so nothing opens:
 * the text is back in New task, and the failed session keeps its error and offers
 * "Edit and try again".
 */
import { useCommands, useDeviceState, useUiValue } from '@podium/client-core/react'
import {
  dropSentTask,
  giveBackSentTask,
  holdsReturnedTask,
  openReturnedTask,
  readSentTasks,
} from '@podium/client-core/sent-task'
import { FIRST_TASK_ACTIVATION_DRAFT_KEY, NEW_TASK_SENT_KEY } from '@podium/client-core/ui-state'
import { sentStart, sentStartError } from '@podium/client-graph/sent-start'
import type { SessionId } from '@podium/model'
import { observer } from 'mobx-react-lite'
import { type JSX, useEffect } from 'react'
import { toast } from 'sonner'
import { useRuntimeUiValue } from '@/app/model-inputs'
import { useWorklistPool } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import { openNewTaskOverlay } from './new-task-overlay'

/** Watches the starts this device sent, until each one ends. Mounted once, by the shell. */
export const CancelledStarts = observer(function CancelledStarts(): null {
  const ui = useDeviceState()
  const pool = useWorklistPool()
  const sent = readSentTasks(useRuntimeUiValue(NEW_TASK_SENT_KEY))
  const selectedIssueId = useUiValue('selectedIssueId')
  const setSelectedIssueId = useUiValue('setSelectedIssueId')
  const setPane = useUiValue('setPane')
  const setView = useUiValue('setView')
  const commands = useCommands<Trpc>().sessions
  const stateOf = (id: SessionId | '') => (pool && id ? sentStart(pool, id) : 'under-way')
  const ended = sent.find(
    ({ draft, waiting }) => !waiting && stateOf(draft.createSessionId) !== 'under-way',
  )?.draft
  const sessionId = ended?.createSessionId
  const state = stateOf(sessionId ?? '')
  // Sent again: the failed start its text came from has been replaced.
  const replaced = sent.find(({ draft }) => stateOf(draft.returnedFrom) === 'failed')?.draft
    .returnedFrom

  useEffect(() => {
    if (replaced) void commands.killSession(replaced)
  }, [replaced, commands])

  // biome-ignore lint/correctness/useExhaustiveDependencies: once per ended start; the rest is read as it is then.
  useEffect(() => {
    if (!pool || !ended || !sessionId || state === 'under-way') return
    if (state === 'started') {
      dropSentTask(ui, sessionId)
      return
    }
    const shown = selectedIssueId === ended.createIssueId
    if (state === 'failed') {
      const free = giveBackSentTask(ui, ended, sentStartError(pool, sessionId))
      // On screen, the failed session says it all.
      if (!shown)
        toast(
          free
            ? 'A start failed. Its text is back in New task.'
            : 'A start failed. New task has newer text, so the failed start keeps its own.',
        )
      return
    }
    const free = giveBackSentTask(ui, ended)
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
  }, [sessionId, state])
  return null
})

/** Bring a failed start's text back into the box, and open it. */
export function useEditFailedStart(sessionId: SessionId): () => void {
  const ui = useDeviceState()
  const view = useUiValue('view')
  const selectedIssueId = useUiValue('selectedIssueId')
  return () => {
    if (openReturnedTask(ui, sessionId))
      openNewTaskOverlay({ view, selectedIssueId, returnFocus: null })
    else toast('New task has newer text. Start or clear that first.')
  }
}

/** On a failed start's session, while this device holds its text: back into the box with it.
 *  The session stays behind the box until the text is started again. */
export const EditFailedStart = observer(function EditFailedStart({
  sessionId,
}: {
  sessionId: SessionId
}): JSX.Element | null {
  const box = useRuntimeUiValue(FIRST_TASK_ACTIVATION_DRAFT_KEY)
  const sent = useRuntimeUiValue(NEW_TASK_SENT_KEY)
  const edit = useEditFailedStart(sessionId)
  if (!holdsReturnedTask(box, sent, sessionId)) return null
  return (
    <Button type="button" size="xs" variant="outline" className="shrink-0" onClick={edit}>
      Edit and try again
    </Button>
  )
})
