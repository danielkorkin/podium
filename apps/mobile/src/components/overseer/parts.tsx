/** What the Overseer's screen is made of on the phone (POD-166): its one filled button, its quiet
 *  link and its text styles. Theme tokens only, so the phone's new design system can take over. */
import { StyleSheet, Text } from 'react-native'
import { color, compactInputSize, font, leading, radius, sans, space } from '../../theme/theme'
import { PressableScale } from '../PressableScale'

export function MainButton({
  label,
  onPress,
  disabled = false,
  filled = true,
}: {
  label: string
  onPress: () => void
  disabled?: boolean
  /** One gold button at a time; the others are grey. */
  filled?: boolean
}) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, filled && styles.filled, disabled && styles.disabled]}
    >
      <Text style={[styles.buttonText, filled && styles.filledText]}>{label}</Text>
    </PressableScale>
  )
}

export function QuietLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={8}
      style={styles.link}
    >
      <Text style={styles.linkText}>{label}</Text>
    </PressableScale>
  )
}

export function Problem({ message }: { message: string }) {
  return (
    <Text style={words.problem} accessibilityRole="alert" accessibilityLiveRegion="polite">
      {message}
    </Text>
  )
}

export const words = StyleSheet.create({
  heading: { ...sans(600), color: color.text, fontSize: font.body, lineHeight: leading(font.body) },
  lead: { ...sans(400), color: color.body, fontSize: font.small, lineHeight: leading(font.small) },
  quiet: {
    ...sans(400),
    color: color.textDim,
    fontSize: font.tiny,
    lineHeight: leading(font.tiny),
  },
  problem: {
    ...sans(400),
    color: color.dangerText,
    fontSize: font.tiny,
    lineHeight: leading(font.tiny),
  },
  input: {
    ...sans(400),
    color: color.text,
    fontSize: compactInputSize,
    lineHeight: 21,
    outlineWidth: 0,
  },
})

const styles = StyleSheet.create({
  button: {
    minHeight: 44,
    borderRadius: radius.xl,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm + 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.fill,
  },
  filled: { backgroundColor: color.accent },
  disabled: { opacity: 0.45 },
  buttonText: {
    ...sans(600),
    color: color.text,
    fontSize: font.small,
    lineHeight: leading(font.small),
    textAlign: 'center',
  },
  filledText: { color: color.onAccent },
  link: { minHeight: 32, justifyContent: 'center', alignSelf: 'flex-start' },
  linkText: { ...sans(500), color: color.accentTint, fontSize: font.small },
})
