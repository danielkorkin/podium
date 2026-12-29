import { StyleSheet, View, type ViewStyle } from 'react-native'
import { color, radius, space } from '../../theme/theme'
import { Glass } from '../Glass'
import { Icon } from '../Icon'
import type { AppIcon } from '../icons'
import { PressableScale } from '../PressableScale'
import { WorkingMark } from '../WorkingMark'
import { AppText, type TextTone } from './AppText'
import { useScaled } from './use-scaled'

export type ButtonKind =
  /** Gold. The one main action on the screen; never two at once. */
  | 'primary'
  /** Grey. Any other action. */
  | 'secondary'
  /** No fill, for the least important choice in a stack. */
  | 'plain'
  /** Red text on grey: deletes, removes or stops something. */
  | 'destructive'

export interface ButtonProps {
  label: string
  onPress: () => void
  kind?: ButtonKind
  icon?: AppIcon
  disabled?: boolean
  /** Shows progress and takes no presses. The label stays, so the button keeps its width. */
  busy?: boolean
  style?: ViewStyle
  accessibilityHint?: string
  testID?: string
}

const INK: Record<ButtonKind, { tone: TextTone; ink: string }> = {
  primary: { tone: 'onGold', ink: color.onAccent },
  secondary: { tone: 'text', ink: color.text },
  plain: { tone: 'text', ink: color.text },
  destructive: { tone: 'red', ink: color.dangerText },
}

export function Button({
  label,
  onPress,
  kind = 'secondary',
  icon,
  disabled = false,
  busy = false,
  style,
  accessibilityHint,
  testID,
}: ButtonProps) {
  const scaled = useScaled()
  // A disabled gold button is not the main action yet, so it is grey until it is.
  const shown = disabled && kind === 'primary' ? 'secondary' : kind
  const { tone, ink } = INK[shown]
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      aria-disabled={disabled || busy}
      aria-busy={busy}
      {...(accessibilityHint ? { accessibilityHint } : {})}
      {...(testID ? { testID } : {})}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        shown === 'primary' && styles.primary,
        (shown === 'secondary' || shown === 'destructive') && styles.secondary,
        shown === 'plain' && styles.plain,
        pressed && styles.pressed,
        style,
      ]}
    >
      {busy ? (
        <WorkingMark size={scaled(18)} tint={ink} label={null} />
      ) : icon ? (
        <Icon as={icon} size={scaled(20)} color={ink} />
      ) : null}
      <AppText strong tone={disabled ? 'dim' : tone} style={styles.label}>
        {label}
      </AppText>
    </PressableScale>
  )
}

/** A round button with a symbol and no words. Liquid Glass on iOS 26, solid before. */
export function RoundButton({
  label,
  icon,
  onPress,
  main = false,
  disabled = false,
}: {
  /** Read by VoiceOver; it is the button's only name. */
  label: string
  icon: AppIcon
  onPress: () => void
  /** The one main action, in gold. */
  main?: boolean
  disabled?: boolean
}) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
    >
      <Glass
        shape="capsule"
        interactive={!disabled}
        {...(main && !disabled ? { tintColor: color.accent } : {})}
        style={styles.round}
      >
        <View>
          <Icon
            as={icon}
            size={20}
            color={disabled ? color.textDim : main ? color.onAccent : color.text}
          />
        </View>
      </Glass>
    </PressableScale>
  )
}

const styles = StyleSheet.create({
  button: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: 12,
    borderRadius: radius.button,
    borderCurve: 'continuous',
  },
  primary: { backgroundColor: color.accent },
  secondary: { backgroundColor: color.raised },
  plain: { minHeight: 44, paddingVertical: space.sm },
  pressed: { opacity: 0.7 },
  label: { textAlign: 'center', flexShrink: 1 },
  round: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
})
