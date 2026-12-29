/**
 * MOTION BY MEANING. Motion only shows that something changed; nothing moves to decorate.
 *
 * Each entry says how long and along which curve. `useMotion()` in `hooks/useMotion` hands out
 * these values, or the Reduce Motion version of them, so a component never asks about the setting
 * itself: with Reduce Motion a change still fades, and nothing slides, grows or loops.
 *
 * Springs for touch and sheets stay in `spring` (`./theme`).
 */
export interface MotionSpec {
  readonly duration: number
  /** Points the element travels while it appears. 0 with Reduce Motion. */
  readonly travel: number
}

export const motion = {
  /** Something appears where the person is looking: the undo bar, a notice. */
  appear: { duration: 260, travel: 16 },
  /** It leaves, faster than it came. */
  leave: { duration: 180, travel: 16 },
  /** A color, a number or a segment changes in place. */
  change: { duration: 200, travel: 0 },
} as const satisfies Record<string, MotionSpec>

export type MotionName = keyof typeof motion

/** Strong ease-out: most of the way at once, then settles. */
export const easeOut = [0.16, 1, 0.3, 1] as const

/** The version of `name` this person should get. */
export function motionFor(name: MotionName, reduceMotion: boolean): MotionSpec {
  const spec = motion[name]
  return reduceMotion ? { duration: Math.min(spec.duration, 150), travel: 0 } : spec
}
