import {
  EASE_OUT,
  MOTION_PRESS_MS,
  MOTION_STATE_MS,
  MOTION_STRUCTURE_MS,
} from '@/lib/motion/tokens'

/**
 * WHAT EACH MOVEMENT IN THE WORK SIDEBAR IS (POD-2080), in the app's own three
 * durations and one curve, as seconds for Motion.
 *
 * Only transform and opacity animate per row. The fold panel's height is the
 * one layout animation, on a single clipped, `contain`ed element.
 */
export const MOTION_S = {
  /** A worklist row arriving. */
  enter: MOTION_STATE_MS / 1000,
  /** A row leaving. `ROW_EXIT_MS` holds the row just past this. */
  exit: MOTION_PRESS_MS / 1000,
  /** Rows and folders sliding to new places after an insert, removal or sort. */
  move: MOTION_STRUCTURE_MS / 1000,
  /** A slot trading places under a drag: it has to keep up with the pointer. */
  slot: MOTION_STATE_MS / 1000,
  foldOpen: MOTION_STRUCTURE_MS / 1000,
  foldClose: MOTION_STATE_MS / 1000,
  /** A folder drag folds every folder's rows away and back. */
  foldQuick: MOTION_PRESS_MS / 1000,
  /** The list cross-fading in when the lane switch changes lane. */
  lane: MOTION_STATE_MS / 1000,
} as const

export { EASE_OUT, EASE_OUT_CSS } from '@/lib/motion/tokens'

/** Rows and folder sections moving to a new layout position. */
export const ROW_LAYOUT_TRANSITION = { duration: MOTION_S.move, ease: EASE_OUT }
