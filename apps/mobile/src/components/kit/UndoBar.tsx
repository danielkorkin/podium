import { useEffect, useRef } from 'react'
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native'
import { useMotion } from '../../hooks/useMotion'
import { easeOut } from '../../theme/motion'
import { color, space } from '../../theme/theme'
import { PressableScale } from '../PressableScale'
import { AppText } from './AppText'
import { Surface } from './Surface'

/**
 * What was just decided, and the way back. The bar only draws; `lib/undo-hold` decides how long
 * Undo is offered, so the button is gone the moment the answer has really been sent.
 */
export function UndoBar({
  message,
  actions,
}: {
  message: string
  /** Undo; or Try again and Discard after a refusal. */
  actions: readonly { label: string; onPress: () => void }[]
}) {
  const { duration, travel } = useMotion('appear')
  const shown = useRef(new Animated.Value(0)).current
  useEffect(() => {
    Animated.timing(shown, {
      toValue: 1,
      duration,
      easing: Easing.bezier(...easeOut),
      useNativeDriver: Platform.OS !== 'web',
    }).start()
  }, [duration, shown])
  return (
    <Animated.View
      style={{
        opacity: shown,
        transform: [
          { translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [travel, 0] }) },
        ],
      }}
    >
      <Surface kind="text" corner={18} style={styles.bar} testID="undo-bar">
        <AppText
          variant="callout"
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={styles.message}
        >
          {message}
        </AppText>
        {actions.length > 0 ? (
          <View style={styles.actions}>
            {actions.map((action) => (
              <PressableScale
                key={action.label}
                accessibilityRole="button"
                accessibilityLabel={action.label}
                onPress={action.onPress}
                style={styles.action}
              >
                <AppText variant="callout" strong style={styles.ink}>
                  {action.label}
                </AppText>
              </PressableScale>
            ))}
          </View>
        ) : null}
      </Surface>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  bar: {
    minHeight: 52,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingLeft: space.lg,
    paddingRight: 6,
    paddingVertical: space.xs,
  },
  message: { color: color.bg, flexGrow: 1, flexShrink: 1, flexBasis: 160, paddingVertical: 8 },
  actions: { flexDirection: 'row' },
  action: { minHeight: 44, paddingHorizontal: 14, justifyContent: 'center' },
  ink: { color: color.bg },
})
