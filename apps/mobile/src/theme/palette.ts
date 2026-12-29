/**
 * EVERY COLOR VALUE THE PHONE OWNS, one row per meaning: light, dark, and both again for Increase
 * Contrast. Screens never read this file; they use `color` from `./theme`, which turns each row
 * into one dynamic color that iOS repaints itself.
 *
 * `palette.test.ts` measures every ink on every ground (4.5:1, and 7:1 with Increase Contrast),
 * so change a value here and the test says whether it can still be read.
 */
export interface Swatch {
  readonly light: string
  readonly dark: string
  readonly highLight: string
  readonly highDark: string
}

const swatch = (light: string, dark: string, highLight = light, highDark = dark): Swatch => ({
  light,
  dark,
  highLight,
  highDark,
})

/** What text and rows sit on. */
export const grounds = {
  /** The screen. */
  ground: swatch('#f1f2f5', '#111215', '#f1f2f5', '#000000'),
  /** A list group or card on the screen. */
  card: swatch('#ffffff', '#1e2025', '#ffffff', '#17181c'),
  /** A sheet. */
  sheet: swatch('#ffffff', '#1a1c20', '#ffffff', '#141518'),
  /** A control or a chip on a card: secondary buttons, tracks, empty segments. */
  raised: swatch('#e6e7ec', '#2b2e35'),
  /** Code, logs and terminal output inside a card. */
  code: swatch('#eceef3', '#17191d'),
  /** The pale gold behind anything that needs the person. */
  goldWash: swatch('#f7eedd', '#2d2820'),
} as const

/** Everything that can be read. There are only two neutral text colors. */
export const inks = {
  ink: swatch('#0d0e10', '#f2f3f5', '#000000', '#ffffff'),
  secondary: swatch('#50535b', '#adb2bb', '#33363c', '#d3d7de'),
  gold: swatch('#6b490f', '#e1bf86', '#4f350a', '#efd5a6'),
  blue: swatch('#1d4ed8', '#8fb2ff', '#1a3fa8', '#b3cbff'),
  red: swatch('#a81d14', '#ff9299', '#83150e', '#ffb8bd'),
  /** In review: the one other blue, shared with the web's stage colors. */
  review: swatch('#0369a1', '#4db2ea', '#024d76', '#8fd0f5'),
  /** Claude's own brand color. Only the agent mark uses it. */
  claude: swatch('#9f3e23', '#e58d70', '#7e311c', '#f0b5a1'),
} as const

/** Filled shapes: dots, bars, borders, the main button. Never text on a ground. */
export const fills = {
  gold: swatch('#d9b477', '#d9b477'),
  /** The edge that keeps a gold fill visible on white (3:1). */
  goldEdge: swatch('#8a6526', '#d9b477', '#6b490f', '#efd5a6'),
  goldWashEdge: swatch('#d8bd8d', '#6d5a3a', '#8a6526', '#d9b477'),
  blue: swatch('#2f6bff', '#6f9dff', '#1d4ed8', '#8fb2ff'),
  blueWash: swatch('#dfe8ff', '#1d2740'),
  review: swatch('#0369a1', '#4db2ea'),
  red: swatch('#d92d3a', '#f0525f', '#a81d14', '#ff9299'),
  redWash: swatch('#fbe5e5', '#371d20'),
  line: swatch('#d9dbe1', '#33363e', '#8b8f99', '#7d828d'),
  lineStrong: swatch('#c3c6ce', '#454952', '#6d717b', '#9a9fa9'),
  pressed: swatch('#dfe1e7', '#33363e'),
  /** What the person wrote, in a chat. White text sits on it. */
  bubble: swatch('#1f47b0', '#2452c9', '#1a3b93', '#1f47b0'),
} as const

/** Text on a gold fill, in both appearances. */
export const onGold = { ink: '#16171a', secondary: '#3d2f16' } as const

/**
 * The bar and button surface where there is no Liquid Glass (iOS 16.4 to 18). Solid, so text on
 * it is as readable as text on a card.
 */
export const solidGlass = {
  fill: swatch('#ffffff', '#2b2e35'),
  edge: swatch('#d9dbe1', '#454952', '#8b8f99', '#9a9fa9'),
} as const
