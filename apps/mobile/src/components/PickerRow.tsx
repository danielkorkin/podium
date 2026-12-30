import { Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { color } from '../theme/theme'
import { AgentMark } from './AgentMark'
import { ComposeMenu, type ComposeMenuItem } from './compose/ComposeMenu'
import { Icon } from './Icon'
import { insetRow } from './InsetGroup'
import { type AppIcon, ChevronsPicker } from './icons'
import { PressableScale } from './PressableScale'

/**
 * One choice of an inset-grouped form: its name, its value and a pull-down of the others. With no
 * items it reads like a disabled SwiftUI menu picker: the same chevron, value and chevron dimmed,
 * so it never looks tappable and its value stays aligned with the rows above.
 */
export function PickerRow({
  label,
  value,
  agent,
  icon,
  items,
}: {
  label: string
  value: string
  /** Draws this agent's mark before the value. */
  agent?: string
  /** Draws this before the value. */
  icon?: AppIcon
  items: readonly ComposeMenuItem[]
}) {
  const { fontScale } = useWindowDimensions()
  // Switch before the accessibility categories, as in the other native lists.
  // Give long machine/model names the full row width and let every line grow.
  const stacked = fontScale > 1.35
  const rowStyle = [insetRow.row, stacked && styles.stackedRow]
  const inert = items.length === 0
  const content = (
    <>
      <Text style={insetRow.label}>{label}</Text>
      <View style={[insetRow.trail, stacked && styles.stackedTrail]}>
        {icon ? <Icon as={icon} size={16 * fontScale} color={color.textDim} /> : null}
        {agent ? <AgentMark kind={agent} size={16 * fontScale} ink={color.textDim} /> : null}
        <Text
          style={[insetRow.value, stacked && styles.stackedValue, inert && styles.inert]}
          numberOfLines={stacked ? undefined : 2}
        >
          {value}
        </Text>
        <View style={inert ? styles.inertIndicator : undefined}>
          <Icon
            as={ChevronsPicker}
            size={(Platform.OS === 'web' ? 16 : 11) * fontScale}
            color={color.textFaint}
          />
        </View>
      </View>
    </>
  )
  if (inert)
    return (
      <View
        accessible
        accessibilityLabel={`${label}, ${value}`}
        accessibilityState={{ disabled: true }}
        aria-disabled={true}
        style={rowStyle}
      >
        {content}
      </View>
    )
  return (
    <ComposeMenu label={label} style={styles.menu} items={items}>
      {(onPress) => {
        // The SwiftUI Menu owns iOS touches. An RN Pressable inside its
        // label would compete for the responder, as in ComposeFieldRow.
        return onPress ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={`${label}, ${value}`}
            accessibilityHint="Opens a menu"
            onPress={onPress}
            style={({ pressed }) => [rowStyle, pressed && insetRow.pressed]}
          >
            {content}
          </PressableScale>
        ) : (
          <View
            accessible
            accessibilityRole="button"
            accessibilityLabel={`${label}, ${value}`}
            accessibilityHint="Opens a menu"
            style={rowStyle}
          >
            {content}
          </View>
        )
      }}
    </ComposeMenu>
  )
}

const styles = StyleSheet.create({
  menu: { alignSelf: 'stretch', minHeight: 44 },
  stackedRow: { flexDirection: 'column', alignItems: 'stretch', gap: 4 },
  stackedTrail: { marginLeft: 0, alignSelf: 'stretch' },
  stackedValue: { flex: 1, textAlign: 'left' },
  inert: { color: color.textFaint },
  inertIndicator: { opacity: 0.5 },
})
