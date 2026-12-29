import type { ReactNode } from 'react'
import type { ColorValue, StyleProp, ViewStyle } from 'react-native'
import { radius } from '../theme/theme'

/** Corner tiers of our own glass pieces: a round or capsule button, chips, or a card (the composer). */
export type GlassShape = 'capsule' | 'control' | 'card'

export interface GlassProps {
  shape?: GlassShape
  /** Lets the system glass react to touches (pressable chips). */
  interactive?: boolean
  /** Tint the glass itself when it must remain visible over a pale document. */
  tintColor?: ColorValue
  style?: StyleProp<ViewStyle>
  children?: ReactNode
}

export const glassRadius = (shape: GlassShape) =>
  shape === 'capsule' ? radius.full : shape === 'card' ? radius.card : radius.control
