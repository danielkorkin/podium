/**
 * A FAILED START'S TEXT, from its session on the phone (POD-68). Nothing opens by itself:
 * CancelledStarts puts the text back in New Task, and the failed session keeps its error and
 * offers "Edit and try again".
 */
import { holdsReturnedTask, openReturnedTask } from '@podium/client-core/sent-task'
import { FIRST_TASK_ACTIVATION_DRAFT_KEY, NEW_TASK_SENT_KEY } from '@podium/client-core/ui-state'
import type { SessionId } from '@podium/model'
import { use, useState } from 'react'
import { Text } from 'react-native'
import { useUiState } from '../client/hooks'
import { usePersistedUiState } from '../hooks/usePersistedUiState'
import { color, font, sans, space } from '../theme/theme'
import { OpenNewTaskContext } from './open-new-task'
import { PressableScale } from './PressableScale'

const asStored = (raw: string | null) => raw
const toStored = (raw: string | null) => raw ?? ''

/** On a failed start's session, while this phone holds its text: back into New Task with it. */
export function EditFailedStart({ sessionId }: { sessionId: SessionId }) {
  const uiState = useUiState()
  const openNewTask = use(OpenNewTaskContext)
  const [box] = usePersistedUiState(FIRST_TASK_ACTIVATION_DRAFT_KEY, asStored, toStored)
  const [sent] = usePersistedUiState(NEW_TASK_SENT_KEY, asStored, toStored)
  const [taken, setTaken] = useState(false)
  if (!openNewTask || !holdsReturnedTask(box, sent, sessionId)) return null
  const edit = () => {
    const opened = openReturnedTask(uiState, sessionId)
    setTaken(!opened)
    if (opened) openNewTask()
  }
  return (
    <>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel="Edit and try again"
        onPress={edit}
        style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: space.md }}
      >
        <Text style={{ ...sans(600), color: color.accentTint, fontSize: font.small }}>
          Edit and try again
        </Text>
      </PressableScale>
      {taken ? (
        <Text
          accessibilityRole="alert"
          style={{ ...sans(), color: color.textDim, fontSize: font.tiny }}
        >
          New Task has newer text. Start or clear that first.
        </Text>
      ) : null}
    </>
  )
}
