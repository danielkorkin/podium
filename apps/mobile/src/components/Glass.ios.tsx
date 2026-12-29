import { GlassView } from 'expo-glass-effect'
import { StyleSheet, View } from 'react-native'
import { liquidGlass } from '../theme/glass'
import { color } from '../theme/theme'
import { type GlassProps, glassRadius } from './glass-shape'

export type { GlassProps, GlassShape } from './glass-shape'

/**
 * Our own glass pieces (composer, chips). iOS 26 draws real Liquid Glass;
 * earlier systems get a solid surface in the same shape,
 * so what is on it never depends on what scrolls behind it.
 */
export function Glass({ shape = 'control', interactive, tintColor, style, children }: GlassProps) {
  const corner = { borderRadius: glassRadius(shape) }
  if (liquidGlass) {
    return (
      <GlassView
        glassEffectStyle="regular"
        isInteractive={interactive}
        tintColor={tintColor}
        style={[corner, style]}
      >
        {children}
      </GlassView>
    )
  }
  return (
    <View style={[styles.solid, corner, tintColor && { backgroundColor: tintColor }, style]}>
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  solid: {
    overflow: 'hidden',
    backgroundColor: color.glass,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.glassEdge,
  },
})
