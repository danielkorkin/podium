/**
 * TEXT STYLES, on the iOS text styles, so every size follows the person's Dynamic Type setting.
 *
 * `ramp` names the system curve React Native scales the style by (`dynamicTypeRamp`), so a
 * footnote grows less than body text, as in Apple's own apps. Use `AppText` from
 * `components/kit`, which applies both; the raw styles are here for native text props.
 */
import type { TextProps, TextStyle } from 'react-native'
import { font, leading, mono, sans, tracking } from './theme'

export type TextVariant =
  | 'largeTitle'
  | 'title'
  | 'title2'
  | 'title3'
  | 'body'
  | 'callout'
  | 'footnote'
  | 'caption'
  | 'code'

export interface TextVariantSpec {
  readonly style: TextStyle
  readonly ramp: NonNullable<TextProps['dynamicTypeRamp']>
}

const variant = (
  size: 34 | 28 | 22 | 20 | 17 | 15 | 13 | 11,
  weight: 400 | 600 | 700,
  ramp: TextVariantSpec['ramp'],
): TextVariantSpec => ({
  ramp,
  style: {
    ...sans(weight),
    fontSize: size,
    lineHeight: leading(size),
    letterSpacing: tracking[size],
  },
})

export const textVariant: Readonly<Record<TextVariant, TextVariantSpec>> = {
  /** The name of a tab. The system header draws it on native screens. */
  largeTitle: variant(34, 700, 'largeTitle'),
  /** The name of one thing: a task, a pull request, the first line of a setup screen. */
  title: variant(28, 700, 'title1'),
  title2: variant(22, 700, 'title2'),
  /** A question that needs an answer. */
  title3: variant(20, 600, 'title3'),
  /** Rows, prose, buttons. */
  body: variant(17, 400, 'body'),
  /** The second line of a row. */
  callout: variant(15, 400, 'subheadline'),
  /** What something needs, and since when; the consequence under an answer. */
  footnote: variant(13, 400, 'footnote'),
  /** Chart labels only. */
  caption: variant(11, 400, 'caption2'),
  /** Code, logs, and commands to type. Never labels. */
  code: {
    ramp: 'footnote',
    style: { ...mono(400), fontSize: font.tiny, lineHeight: 20 },
  },
}

/** From this text size up, side by side becomes stacked and one-line text may wrap. */
export const LARGE_TEXT_SCALE = 1.35
