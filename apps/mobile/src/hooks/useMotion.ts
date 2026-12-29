import { type MotionName, type MotionSpec, motionFor } from '../theme/motion'
import { useReduceMotion } from './useReduceMotion'

/** The motion for `name`, already adjusted for the Reduce Motion setting. */
export function useMotion(name: MotionName): MotionSpec {
  return motionFor(name, useReduceMotion())
}
