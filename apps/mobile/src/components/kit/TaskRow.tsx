import { StyleSheet, View } from 'react-native'
import { color, space } from '../../theme/theme'
import { PressableScale } from '../PressableScale'
import { AppText, type TextTone } from './AppText'
import { TASK_STATE_WORDS, TaskSquare, type TaskState } from './TaskSquare'
import { useLargeText } from './use-scaled'

export interface TaskRowProps {
  /** The task's ID, such as "AUR-6". */
  id: string
  title: string
  state: TaskState
  /** What is going on, in plain words: "Checking sign-in in Safari". */
  detail: string
  /** How long it has been working. Leave it out while offline: a stale timer lies. */
  time?: string
  onPress: () => void
  onLongPress?: () => void
  testID?: string
}

const DETAIL_TONE: Readonly<Record<TaskState, TextTone>> = {
  needsYou: 'gold',
  working: 'blue',
  stopped: 'red',
  done: 'dim',
  idle: 'dim',
}

/** A task in a list: its square, its name, and one line about what it is doing now. */
export function TaskRow({
  id,
  title,
  state,
  detail,
  time,
  onPress,
  onLongPress,
  testID,
}: TaskRowProps) {
  const large = useLargeText()
  const timer = time ? (
    <AppText variant="callout" tone={state === 'working' ? 'blue' : 'dim'} style={styles.time}>
      {time}
    </AppText>
  ) : null
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={[title, TASK_STATE_WORDS[state], detail, time, id]
        .filter((part, index, all) => part && all.indexOf(part) === index)
        .join(', ')}
      {...(testID ? { testID } : {})}
      {...(onLongPress ? { onLongPress } : {})}
      scaleTo={1}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <TaskSquare id={id} state={state} />
      <View style={styles.text}>
        <AppText>{title}</AppText>
        <AppText variant="callout" tone={DETAIL_TONE[state]} strong={state === 'needsYou'}>
          {detail}
        </AppText>
        {large ? timer : null}
      </View>
      {large ? null : timer}
    </PressableScale>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  pressed: { backgroundColor: color.pressed },
  text: { flex: 1, minWidth: 0 },
  time: { fontVariant: ['tabular-nums'], paddingTop: 2 },
})
