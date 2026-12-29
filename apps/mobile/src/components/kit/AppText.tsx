import { Text, type TextProps } from 'react-native'
import { color, sans } from '../../theme/theme'
import { type TextVariant, textVariant } from '../../theme/type'

export type TextTone = 'text' | 'dim' | 'gold' | 'blue' | 'red' | 'onGold' | 'onGoldDim'

const TONE: Readonly<Record<TextTone, string>> = {
  text: color.text,
  dim: color.textDim,
  gold: color.needsYouText,
  blue: color.workingText,
  red: color.dangerText,
  onGold: color.onAccent,
  onGoldDim: color.onAccentDim,
}

/**
 * Text in one of the app's styles. It follows Dynamic Type along the matching system curve, so a
 * screen never sets a font size, line height or color of its own.
 */
export function AppText({
  variant = 'body',
  tone = 'text',
  strong = false,
  style,
  ...rest
}: TextProps & { variant?: TextVariant; tone?: TextTone; strong?: boolean }) {
  const spec = textVariant[variant]
  return (
    <Text
      dynamicTypeRamp={spec.ramp}
      {...rest}
      style={[
        spec.style,
        { color: TONE[tone] },
        strong && variant !== 'code' ? sans(600) : null,
        style,
      ]}
    />
  )
}
