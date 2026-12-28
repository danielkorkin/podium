import { useCommands } from '@podium/client-core/react'
import type { EffectModel } from '@podium/client-graph/models'
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { issueObserver as observer } from '../client/issue-observer'
import { useMobilePool } from '../client/mobile-pool'
import type { MobileTrpc } from '../client/trpc'
import { color, font, leading, radius, sans, space } from '../theme/theme'
import { PressableScale } from './PressableScale'
import { WorkingMark } from './WorkingMark'

/** A start of this task is waiting while my written rules are read (POD-64); it can be cancelled. */
export const IssueChoosingAgentNote = observer(function IssueChoosingAgentNote({
  issueId,
}: {
  issueId: string
}) {
  const { cancelEffect } = useCommands<MobileTrpc>().sessions
  const start = useMobilePool()?.issueObject(issueId).choosingAgent
  return start ? <ChoosingAgentNote key={start.id} start={start} onCancel={cancelEffect} /> : null
})

const CHOOSING = {
  id: 'choosing-agent',
  waiting: 'Choosing an agent with your written rules…',
  cancelling: 'Cancelling the start…',
  cancel: 'Cancel start',
}
/** The start waits for the project's setup (POD-18); without it, the agent starts at once. */
export const SETUP_NOTE = {
  id: 'waits-for-setup',
  waiting: 'The agent starts when project setup is finished…',
  cancelling: 'Cancelling project setup…',
  cancel: 'Start without setup',
}

/** The web's note (its ChoosingAgentNote.tsx), in the same words. */
export const ChoosingAgentNote = observer(function ChoosingAgentNote({
  start,
  words = CHOOSING,
  onCancel,
}: {
  start: EffectModel
  words?: typeof CHOOSING
  onCancel: (id: string) => Promise<unknown>
}) {
  const [asked, setAsked] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cancelling = asked || start.cancelRequested
  const cancel = () => {
    setAsked(true)
    setError(null)
    void onCancel(start.id).catch((cause: unknown) => {
      setAsked(false)
      setError(cause instanceof Error ? cause.message : String(cause))
    })
  }
  return (
    <View testID={words.id} style={styles.note}>
      <View style={styles.row}>
        <WorkingMark size={16} label={null} />
        <Text accessibilityLiveRegion="polite" style={styles.text}>
          {cancelling ? words.cancelling : words.waiting}
        </Text>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={words.cancel}
          accessibilityState={{ disabled: cancelling }}
          disabled={cancelling}
          onPress={cancel}
          style={({ pressed }) => [
            styles.button,
            pressed && styles.pressed,
            cancelling && styles.disabled,
          ]}
        >
          <Text style={styles.buttonText}>{words.cancel}</Text>
        </PressableScale>
      </View>
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  )
})

const styles = StyleSheet.create({
  note: {
    paddingLeft: space.md,
    borderRadius: radius.card,
    backgroundColor: color.groupedCard,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  text: {
    ...sans(400),
    flex: 1,
    paddingVertical: space.sm,
    color: color.textDim,
    fontSize: font.small,
    lineHeight: leading(font.small),
  },
  button: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.control,
  },
  buttonText: { ...sans(500), color: color.accentTint, fontSize: font.small },
  pressed: { backgroundColor: color.surfacePressed },
  disabled: { opacity: 0.5 },
  error: {
    ...sans(400),
    color: color.dangerText,
    fontSize: font.small,
    paddingRight: space.md,
    paddingBottom: space.sm,
  },
})
