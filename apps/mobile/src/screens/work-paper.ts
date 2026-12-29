import { adaptiveColor } from '../theme/platform-colors'
import { color } from '../theme/theme'

/** The colors of the native Work and Tasks lists, on the phone's own ground. */
export const workPaper = {
  ground: color.bg,
  /** The system cell's own values: a row in any other color loses the List's touch highlight. */
  card: adaptiveColor('#ffffff', '#1c1c1e', '#ffffff', '#2c2c2e'),
  ink: color.text,
  secondary: color.textDim,
  tertiary: color.textDim,
  separator: color.border,
  fill: color.raised,
} as const
