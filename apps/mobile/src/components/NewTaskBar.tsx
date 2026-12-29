import { StyleSheet, View } from 'react-native'
import { useConnected } from '../client/hooks'
import { color, space } from '../theme/theme'
import { Icon } from './Icon'
import { Plus } from './icons'
import { AppText } from './kit'
import { NewWorkButton } from './NewWorkButton'
import { PressableScale } from './PressableScale'

/**
 * NEW TASK, above the tabs (iOS 26). iOS draws the glass around it and keeps two copies of it, one
 * for the open tab bar and one for the folded one, so it holds no state of its own. Before iOS 26
 * and on the web the same action is a header button.
 */
export function NewTaskBar({ inline = false }: { inline?: boolean }) {
  const connected = useConnected()
  const label = connected || inline ? 'New task' : 'New task, starts when online'
  return (
    <NewWorkButton
      renderTrigger={(open) => (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={label}
          scaleTo={1}
          onPress={() => open()}
          style={({ pressed }) => [styles.bar, pressed && styles.pressed]}
        >
          <View style={styles.row}>
            <Icon as={Plus} size={18} color={color.text} />
            {/* The bar has one height at every text size, as the tab bar does. */}
            <AppText strong numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {label}
            </AppText>
          </View>
        </PressableScale>
      )}
    />
  )
}

const styles = StyleSheet.create({
  bar: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: space.lg,
    // Solid on purpose: list text read through the glass as ghosts behind the label.
    borderRadius: 999,
    borderCurve: 'continuous',
    backgroundColor: color.card,
  },
  pressed: { opacity: 0.6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
})
