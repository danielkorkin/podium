import { Platform } from 'react-native'
import { fontFaces } from './font-family'
import { fills, grounds, inks, onGold, type Swatch, solidGlass } from './palette'
import { adaptiveColor } from './platform-colors'

export { adaptiveColor } from './platform-colors'

/** The plain values behind the main tokens, for native consumers that need a string. */
export const appearancePalette = {
  light: {
    bg: grounds.ground.light,
    sunken: grounds.code.light,
    surface: grounds.card.light,
    raised: grounds.raised.light,
    text: inks.ink.light,
    body: inks.ink.light,
    dim: inks.secondary.light,
  },
  dark: {
    bg: grounds.ground.dark,
    sunken: grounds.code.dark,
    surface: grounds.card.dark,
    raised: grounds.raised.dark,
    text: inks.ink.dark,
    body: inks.ink.dark,
    dim: inks.secondary.dark,
  },
} as const

/** One dynamic color from a palette row. iOS repaints it when the appearance changes. */
const dynamic = (row: Swatch) => adaptiveColor(row.light, row.dark, row.highLight, row.highDark)

const ground = dynamic(grounds.ground)
const card = dynamic(grounds.card)
const raised = dynamic(grounds.raised)
const code = dynamic(grounds.code)
const goldWash = dynamic(grounds.goldWash)
const goldWashEdge = dynamic(fills.goldWashEdge)
const ink = dynamic(inks.ink)
const secondary = dynamic(inks.secondary)
const goldText = dynamic(inks.gold)
const blueText = dynamic(inks.blue)
const redText = dynamic(inks.red)
const blueWash = dynamic(fills.blueWash)
const redWash = dynamic(fills.redWash)
const line = dynamic(fills.line)
const pressed = dynamic(fills.pressed)

/**
 * COLOR BY MEANING. See README.md in this folder for when to use what.
 *
 * - Gold: it needs the person, or it is the one main action on the screen. Nothing else.
 * - Blue: working, or done.
 * - Red: failed or stopped, and actions that cannot be undone.
 * - Text: `text` and `textDim`. There is no third grey.
 *
 * New code uses the names in the first block. The rest are older names that point at the same
 * values, so screens that have not been redrawn yet already have the new colors.
 */
export const color = {
  // Grounds
  /** The screen. */
  bg: ground,
  /** A list group or card on the screen. */
  card,
  /** A sheet. */
  sheet: dynamic(grounds.sheet),
  /** A secondary button, a track, an empty segment. */
  raised,
  /** Code and logs inside a card. */
  code,
  /** Pressed row or control. */
  pressed,
  // Text
  text: ink,
  textDim: secondary,
  // Lines
  /** Between rows, and around a plain option. */
  border: line,
  borderStrong: dynamic(fills.lineStrong),
  // Gold: needs you, or the one main action
  accent: fills.gold.light,
  onAccent: onGold.ink,
  onAccentDim: onGold.secondary,
  accentEdge: dynamic(fills.goldEdge),
  needsYou: fills.gold.light,
  needsYouText: goldText,
  needsYouBg: goldWash,
  needsYouBorder: goldWashEdge,
  // Blue: working or done
  working: dynamic(fills.blue),
  workingText: blueText,
  workingBg: blueWash,
  /** In review, as text or a fill. */
  review: dynamic(inks.review),
  // Red: failed, stopped, destructive
  danger: dynamic(fills.red),
  dangerText: redText,
  dangerBg: redWash,
  // Chat
  userBubble: dynamic(fills.bubble),
  onUserBubble: '#ffffff',
  /** Bars and buttons where the system has no Liquid Glass. */
  glass: dynamic(solidGlass.fill),
  glassEdge: dynamic(solidGlass.edge),
  clear: 'transparent',

  // ---- Older names, same values. Do not use them in new code. ----
  bgGradientTop: ground,
  bgSunken: code,
  engraved: ground,
  bar: ground,
  rail: card,
  bgRaised: card,
  surface: card,
  surfaceHigh: raised,
  surfacePressed: pressed,
  elevated: raised,
  groupedBg: ground,
  groupedCard: card,
  cardPressed: pressed,
  hairline: line,
  hairlineBar: line,
  fill: raised,
  secondaryFill: raised,
  tertiaryFill: raised,
  quaternaryFill: raised,
  body: ink,
  textFaint: secondary,
  textMicro: secondary,
  label: secondary,
  accentSoft: goldWash,
  accentBorder: goldWashEdge,
  accentGradient: ['#dfc08c', '#d3a861'] as const,
  accentTint: goldText,
  accentText: onGold.ink,
  needsYouSoft: goldWash,
  workingSoft: blueWash,
  success: dynamic(fills.blue),
  successText: blueText,
  idle: secondary,
  idleSoft: raised,
  idleBg: raised,
  dangerSoft: redWash,
  info: dynamic(fills.blue),
  claude: '#d97757',
  claudeText: dynamic(inks.claude),
  userBubbleGradient: ['#2452c9', '#1c41a4'] as const,
  assistantBubble: card,
  toolText: secondary,
} as const

/**
 * One 4pt grid. Every margin, gap and inset is a multiple of four: `grid(3)` is
 * the 12pt card inset, `grid(4)` the 16pt screen margin.
 */
export const grid = (steps: number) => steps * 4

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const

/** The side margin of a page: headers, lists and forms all stand on it. */
export const gutter = Platform.OS === 'web' ? 20 : space.lg

/**
 * Inset groups follow the iOS 26 native List shape. Decision tiles keep `card`
 * 8, buttons and chips use `control` 6, and nested thumbnails use `inner` 4.
 * System glass, the tab bar and sheets keep the shapes UIKit draws.
 */
export const radius = {
  /** Groups, panels and cards on the screen. */
  group: 26,
  /** Buttons, answer options and fields. */
  button: 14,
  /** The top corners of a sheet. */
  sheet: 38,
  /** Code blocks and thumbnails inside a card. */
  block: 12,
  // ---- Older names. New code uses the three above, or `full` for a capsule. ----
  card: 14,
  /** Inset-grouped list cards follow the iOS 26 native List shape. */
  insetGroup: Platform.OS === 'ios' ? 26 : 14,
  control: 6,
  inner: 4,
  xs: 5,
  sm: 6,
  md: 7,
  lg: 10,
  xl: 14,
  /**
   * Floating bottom-edge surfaces (the composer capsule; the tab bar's own is
   * 28 for its taller capsule). Deliberately fixed rather than `full`: a pill
   * radius reads right on a one-line composer and turns a six-line one into a
   * stadium, because the clamp follows the height.
   */
  xxl: 24,
  full: 999,
} as const

/**
 * Type scale, re-based onto iPhone sizes [POD-366].
 *
 * The app used to top out at 13px body — iOS's *footnote* size — which is why
 * it read as a desktop tool shrunk onto a phone, and why the web export needed
 * `maximum-scale=1` to stop Safari auto-zooming every sub-16px input. Each step
 * now lands on an iOS system size: body 17, subhead 15, footnote 13, caption 11.
 *
 * Use the tokens. Arithmetic on them (`font.small - 0.5`) is what produced 34
 * distinct sizes across 178 call sites; if a step is missing, add one here.
 */
export const font = {
  largeTitle: 28,
  title: 22,
  heading: 20,
  /** Primary readable content — row titles, transcript prose, inputs. */
  body: 17,
  /** Secondary text — descriptions, chips, table cells. */
  small: 15,
  /** Metadata — timestamps, status lines, tool rows. */
  tiny: 13,
  /** Micro labels — mono section labels, counts, badges. */
  micro: 11,
} as const

/**
 * Text size for a compact input. iOS zooms the whole web app in when a field
 * under 16px takes focus, and never zooms back out.
 */
export const compactInputSize = Platform.OS === 'web' ? 16 : font.small

const IOS_LEADING = {
  34: 41,
  28: 34,
  22: 28,
  20: 25,
  17: 22,
  16: 21,
  15: 20,
  13: 18,
  12: 16,
  11: 13,
} as const

/**
 * iOS Dynamic Type leading at the default Large size. Prose deliberately
 * deviates from the platform table: 1.45 (17 -> 25) reads better for multiline
 * agent output at this narrow measure than the system Body leading of 22.
 */
export const leading = (size: keyof typeof IOS_LEADING, density: 'prose' | 'ui' = 'ui') =>
  density === 'prose' ? Math.round(size * 1.45) : IOS_LEADING[size]

/**
 * SF's tracking curve, used as a starting point for Geist: tight at text sizes,
 * neutral around captions, and loose again above 24pt.
 */
export const tracking = {
  34: 0.4,
  28: 0.38,
  22: -0.26,
  20: -0.45,
  17: -0.43,
  16: -0.31,
  15: -0.23,
  13: -0.08,
  12: 0,
  11: 0.06,
} as const

/** React Native spring constants converted from SwiftUI's published presets. */
export const spring = {
  /** iOS system default — anything with no better answer. (response .55, zeta 1) */
  default: { stiffness: 130, damping: 23, mass: 1 },
  /** SwiftUI .smooth — no overshoot. Sheet/accessory settle. */
  smooth: { stiffness: 158, damping: 25, mass: 1 },
  /** SwiftUI .snappy — the detent snap. */
  snappy: { stiffness: 158, damping: 21.4, mass: 1 },
  /** SwiftUI .bouncy — reserve for intentionally playful motion. */
  bouncy: { stiffness: 158, damping: 17.6, mass: 1 },
  /** Press feedback — faster than an Apple preset and critically damped. */
  press: { stiffness: 322, damping: 36, mass: 1 },
} as const

/**
 * Geist / Geist Mono, with regular and semibold static faces embedded on native
 * and loaded by the web launch root. Medium and bold requests intentionally use
 * semibold so the app keeps its emphasis hierarchy without shipping near-identical
 * extra files. Use these instead of fontWeight — mixing a weight-specific family
 * with fontWeight makes Android synthesize fake bolds.
 */
export const sans = (weight: 400 | 500 | 600 | 700 = 400) =>
  Platform.select({
    ios: {
      fontFamily: undefined,
      fontWeight: String(weight) as '400' | '500' | '600' | '700',
    },
    default: {
      fontFamily: {
        400: fontFaces.sansRegular,
        500: fontFaces.sansSemiBold,
        600: fontFaces.sansSemiBold,
        700: fontFaces.sansSemiBold,
      }[weight],
    },
  })!

export const mono = (weight: 400 | 500 | 600 | 700 = 400) =>
  ({
    fontFamily: {
      400: fontFaces.monoRegular,
      500: fontFaces.monoSemiBold,
      600: fontFaces.monoSemiBold,
      700: fontFaces.monoSemiBold,
    }[weight],
  }) as const

/** The 44px a thumb needs. iOS and Android get it from PressableScale itself. */
export const webTarget =
  Platform.OS === 'web'
    ? ({ minHeight: 44, alignItems: 'center', justifyContent: 'center' } as const)
    : {}

/** Mono micro-label style (project/scope labels): tracking ≈ .12em. */
export const monoLabel = (size: number = font.micro) =>
  ({
    ...mono(500),
    fontSize: size,
    letterSpacing: size * 0.12,
    textTransform: 'uppercase',
  }) as const

export type AttentionTone = 'needsYou' | 'working' | 'idle' | 'danger' | 'accent'

export const tone: Record<AttentionTone, { fg: string; bg: string; border: string }> = {
  needsYou: {
    fg: color.needsYouText,
    bg: color.needsYouSoft,
    border: color.needsYouBorder,
  },
  working: {
    fg: color.workingText,
    bg: color.workingSoft,
    border: color.working,
  },
  idle: {
    fg: color.idle,
    bg: color.idleSoft,
    border: color.border,
  },
  danger: {
    fg: color.dangerText,
    bg: color.dangerSoft,
    border: color.danger,
  },
  accent: {
    fg: color.accentTint,
    bg: color.accentSoft,
    border: color.accentBorder,
  },
}

/** Depth: shadow + hairline border together (either alone reads flat). */
export const elevation = {
  card: Platform.select({
    web: {
      boxShadow: '0 2px 12px rgba(0,0,0,0.4), 0 1px 2px rgba(0,0,0,0.45)',
    },
    default: {
      shadowColor: '#000',
      shadowOpacity: 0.4,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 3 },
      elevation: 5,
    },
  }) as object,
  raised: Platform.select({
    web: {
      boxShadow: '0 8px 24px rgba(0,0,0,0.55), 0 2px 6px rgba(0,0,0,0.45)',
    },
    default: {
      shadowColor: '#000',
      shadowOpacity: 0.55,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 8 },
      elevation: 12,
    },
  }) as object,
  glow: (glowColor: string) =>
    Platform.select({
      web: { boxShadow: `0 0 24px ${glowColor}, 0 2px 16px rgba(0,0,0,0.4)` },
      default: {
        shadowColor: glowColor,
        shadowOpacity: 0.5,
        shadowRadius: 16,
        shadowOffset: { width: 0, height: 2 },
        elevation: 8,
      },
    }) as object,
} as const
