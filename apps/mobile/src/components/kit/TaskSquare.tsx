import { StyleSheet, Text, View } from 'react-native'
import { color, mono } from '../../theme/theme'

/** What a task's square says. The same five on every surface. */
export type TaskState = 'needsYou' | 'working' | 'stopped' | 'done' | 'idle'

export const TASK_STATE_WORDS: Readonly<Record<TaskState, string>> = {
  needsYou: 'Needs you',
  working: 'Working',
  stopped: 'Stopped',
  done: 'Done',
  idle: 'Not started',
}

const LOOK: Readonly<Record<TaskState, { fill: string; edge: string; ink: string }>> = {
  needsYou: { fill: color.accent, edge: color.accentEdge, ink: color.onAccent },
  working: { fill: color.workingBg, edge: color.working, ink: color.workingText },
  stopped: { fill: color.dangerBg, edge: color.danger, ink: color.dangerText },
  done: { fill: color.raised, edge: color.border, ink: color.textDim },
  idle: { fill: color.raised, edge: color.borderStrong, ink: color.textDim },
}

/** "AUR-14" is AUR over 14; an ID without a prefix is # over the number. */
export function squareLines(id: string): { prefix: string; number: string } {
  const match = id.trim().match(/^(.+?)[-_\s]+(\d+)$/)
  if (match?.[1] && match[2]) return { prefix: match[1].toUpperCase(), number: match[2] }
  return { prefix: '#', number: id.replace(/^#/, '') }
}

/**
 * The task's ID in a square whose color is its state. A picture of the state, not text to read:
 * it does not grow with Dynamic Type, and VoiceOver hears the row's own words instead.
 */
export function TaskSquare({
  id,
  state,
  size = 36,
}: {
  id: string
  state: TaskState
  size?: number
}) {
  const look = LOOK[state]
  const { prefix, number } = squareLines(id)
  const long = Math.max(prefix.length, number.length * 1.45)
  // Four letters over four digits still fit inside the border.
  const fit = Math.min(1, 4.4 / long)
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[
        styles.square,
        {
          width: size,
          height: size,
          borderRadius: size * 0.27,
          backgroundColor: look.fill,
          borderColor: look.edge,
        },
        state === 'idle' && styles.dashed,
      ]}
    >
      <Text
        allowFontScaling={false}
        numberOfLines={1}
        style={[mono(700), { color: look.ink, fontSize: size * 0.215, lineHeight: size * 0.27 }]}
      >
        {prefix.slice(0, 5)}
      </Text>
      <Text
        allowFontScaling={false}
        numberOfLines={1}
        style={[
          mono(700),
          { color: look.ink, fontSize: size * 0.35 * fit, lineHeight: size * 0.38 },
        ]}
      >
        {number}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  square: {
    borderWidth: 1.5,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  dashed: { borderStyle: 'dashed' },
})
