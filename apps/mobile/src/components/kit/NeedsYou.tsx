import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { color, space } from '../../theme/theme'
import { PressableScale } from '../PressableScale'
import { AppText } from './AppText'
import { ListGroup, ListRow, ROW_INSET } from './List'
import { TaskSquare } from './TaskSquare'

/** One thing that needs the person. The caller gets reason and time from the shared model. */
export interface NeedsYouItem {
  key: string
  /** The task's ID, such as "AUR-1". */
  id: string
  task: string
  /** The question itself, or "Dark mode is ready to merge". */
  question: string
  /** "answer", "approve", "review", "decide": the word after "Needs you:". */
  reason: string
  /** How long it has waited: "49 min". */
  waited?: string
}

/** "Needs you: answer · 49 min", the one wording for it. */
export function needsYouLine(reason: string, waited?: string): string {
  return waited ? `Needs you: ${reason} · ${waited}` : `Needs you: ${reason}`
}

const FIRST = 3

/**
 * What needs the person, at the top of Work: each question written out, longest wait first (the
 * caller's order). Shows three; "Show all" opens the rest. Draws nothing when nothing is waiting.
 */
export function NeedsYouPanel({
  items,
  onOpen,
}: {
  items: readonly NeedsYouItem[]
  onOpen: (item: NeedsYouItem) => void
}) {
  const [all, setAll] = useState(false)
  const shown = all ? items : items.slice(0, FIRST)
  return (
    <ListGroup kind="goldWash" inset={ROW_INSET.square} testID="needs-you-panel">
      {shown.map((item) => (
        <PressableScale
          key={item.key}
          accessibilityRole="button"
          accessibilityLabel={`${needsYouLine(item.reason, item.waited)}. ${item.question} ${item.task}, ${item.id}`}
          scaleTo={1}
          onPress={() => onOpen(item)}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <TaskSquare id={item.id} state="needsYou" />
          <View style={styles.text}>
            <AppText variant="callout" tone="dim">
              {item.task}
            </AppText>
            <AppText variant="title3">{item.question}</AppText>
            <AppText variant="footnote" tone="gold" strong>
              {needsYouLine(item.reason, item.waited)}
            </AppText>
          </View>
        </PressableScale>
      ))}
      {items.length > FIRST ? (
        <ListRow
          key="all"
          title={all ? 'Show fewer' : `Show all ${items.length}`}
          acts
          onPress={() => setAll((open) => !open)}
        />
      ) : null}
    </ListGroup>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingTop: 14,
    paddingBottom: 13,
  },
  pressed: { backgroundColor: color.needsYouBorder },
  text: { flex: 1, minWidth: 0, gap: space.xs },
})
