import { StyleSheet, View } from 'react-native'
import { color } from '../../theme/theme'

export type ProgressPart = 'done' | 'review' | 'working' | 'needsYou' | 'stopped' | 'open'

const FILL: Readonly<Record<ProgressPart, string>> = {
  done: color.working,
  review: color.review,
  working: color.workingBg,
  needsYou: color.accent,
  stopped: color.danger,
  open: color.raised,
}
const EDGE: Partial<Record<ProgressPart, string>> = {
  working: color.working,
  needsYou: color.accentEdge,
}

/** One segment for each sub-task, in the color of its state. The words beside it give the count. */
export function SectionProgress({
  parts,
  label,
}: {
  parts: readonly ProgressPart[]
  /** For VoiceOver. Defaults to "1 of 4 done". */
  label?: string
}) {
  if (parts.length === 0) return null
  const done = parts.filter((part) => part === 'done').length
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label ?? `${done} of ${parts.length} done`}
      aria-valuemin={0}
      aria-valuemax={parts.length}
      aria-valuenow={done}
      style={[styles.bar, parts.length > 20 && styles.tight]}
    >
      {parts.map((part, index) => (
        <View
          // The segments are positions: nothing moves between them.
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          key={index}
          style={[
            styles.part,
            { backgroundColor: FILL[part] },
            EDGE[part] ? { borderWidth: 1, borderColor: EDGE[part] } : null,
          ]}
        />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', gap: 3 },
  tight: { gap: 1 },
  part: { flex: 1, height: 6, borderRadius: 3 },
})
