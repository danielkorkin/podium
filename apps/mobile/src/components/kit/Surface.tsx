import type { ReactNode } from 'react'
import { StyleSheet, useColorScheme, View, type ViewProps } from 'react-native'
import { color, radius } from '../../theme/theme'

export type SurfaceKind =
  | 'card'
  /** A group inside a sheet, where a card would be white on white. */
  | 'ground'
  | 'goldWash'
  | 'code'
  | 'raised'
  | 'sheet'
  | 'text'

const FILL: Readonly<Record<SurfaceKind, string>> = {
  card: color.card,
  ground: color.bg,
  goldWash: color.needsYouBg,
  code: color.code,
  raised: color.raised,
  sheet: color.sheet,
  text: color.text,
}
const EDGE: Partial<Record<SurfaceKind, string>> = { goldWash: color.needsYouBorder }

/**
 * A filled, rounded area. Its background is a separate view that is made again when the phone
 * changes between light and dark: a background drawn by a view that stays mounted off screen can
 * keep the old color (POD-173 critique, "parts stuck dark"). What is inside stays mounted.
 */
export function Surface({
  kind = 'card',
  corner = radius.group,
  outlined = false,
  style,
  children,
  ...rest
}: ViewProps & {
  kind?: SurfaceKind
  corner?: number
  /** A plain line around it, for an option on a card of the same color. */
  outlined?: boolean
  children?: ReactNode
}) {
  const scheme = useColorScheme()
  const edge = EDGE[kind] ?? (outlined ? color.border : undefined)
  const shape = { borderRadius: corner, borderCurve: 'continuous' as const }
  return (
    <View {...rest} style={[shape, styles.clip, style]}>
      <View
        key={scheme ?? 'light'}
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          shape,
          { backgroundColor: FILL[kind] },
          edge ? { borderWidth: 1, borderColor: edge } : null,
        ]}
      />
      {children}
    </View>
  )
}

const styles = StyleSheet.create({ clip: { overflow: 'hidden' } })
