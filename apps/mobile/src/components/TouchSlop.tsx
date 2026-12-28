import { type Insets, Platform, View } from 'react-native'

/**
 * `hitSlop` for the web: react-native-web ignores the prop, so a 28pt header
 * button was a 28px target in the phone web app. This transparent child
 * reaches past its pressable, and a touch on it is a touch on the pressable.
 * Native honours the prop itself and draws nothing here.
 */
export function TouchSlop({ hitSlop }: { hitSlop?: number | Insets | null }) {
  if (Platform.OS !== 'web' || !hitSlop) return null
  const {
    top = 0,
    right = 0,
    bottom = 0,
    left = 0,
  } = typeof hitSlop === 'number'
    ? { top: hitSlop, right: hitSlop, bottom: hitSlop, left: hitSlop }
    : hitSlop
  return (
    <View
      aria-hidden
      testID="touch-slop"
      style={{ position: 'absolute', top: -top, right: -right, bottom: -bottom, left: -left }}
    />
  )
}
