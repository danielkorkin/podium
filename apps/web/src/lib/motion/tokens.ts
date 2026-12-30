/**
 * The three durations and the one curve for motion a script drives (WAAPI, Motion).
 * They restate `--motion-*` in index.css; tokens.test.ts keeps the two equal. A
 * script must ask `prefers-reduced-motion` itself: the CSS switch does not reach here.
 */
export const MOTION_PRESS_MS = 100
export const MOTION_STATE_MS = 150
export const MOTION_STRUCTURE_MS = 220
/** How long a mark that points something out stays. A hold, not a movement. */
export const MOTION_HOLD_MS = 1400
export const EASE_OUT = [0.22, 1, 0.36, 1] as const
export const EASE_OUT_CSS = 'cubic-bezier(0.22, 1, 0.36, 1)'
