import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { color, radius } from '../../theme/theme'
import { Icon } from '../Icon'
import { Pencil } from '../icons'
import { PressableScale } from '../PressableScale'
import { useOpenMarkup } from './markup-context'

/** Room beside a thumbnail for its remove button: over the thumbnail, that button's
 *  target would take most of the presses meant for drawing. */
export const REMOVE_ROOM = 44
/** Grows a remove button's target away from the thumbnail only. */
export const REMOVE_SLOP = { top: 8, right: 8, bottom: 8 } as const

/** An unsent image: press it to draw on it. Drawing adds a second chip; this one
 *  stays until it is removed. */
export function DrawThumb({
  uri,
  name,
  children,
}: {
  uri: string
  name: string
  children: ReactNode
}) {
  const open = useOpenMarkup()
  if (!open) return children
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`Draw on ${name}`}
      onPress={() => open({ uri, label: name })}
      style={styles.thumb}
    >
      {children}
      <View pointerEvents="none" style={styles.badge}>
        <Icon as={Pencil} size={11} color={color.bg} />
      </View>
    </PressableScale>
  )
}

const styles = StyleSheet.create({
  thumb: { alignSelf: 'flex-start' },
  badge: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: color.text,
  },
})
