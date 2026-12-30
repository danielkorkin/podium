import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  EASE_OUT,
  EASE_OUT_CSS,
  MOTION_HOLD_MS,
  MOTION_PRESS_MS,
  MOTION_STATE_MS,
  MOTION_STRUCTURE_MS,
} from './tokens'

const css = readFileSync(join(import.meta.dirname, '../../index.css'), 'utf8')

it('script-driven motion uses the numbers the stylesheet declares', () => {
  expect(css).toContain(`--motion-press: ${MOTION_PRESS_MS}ms;`)
  expect(css).toContain(`--motion-state: ${MOTION_STATE_MS}ms;`)
  expect(css).toContain(`--motion-structure: ${MOTION_STRUCTURE_MS}ms;`)
  expect(css).toContain(`--motion-hold: ${MOTION_HOLD_MS}ms;`)
  expect(css).toContain(`--motion-ease-out: ${EASE_OUT_CSS};`)
  expect(EASE_OUT_CSS).toBe(`cubic-bezier(${EASE_OUT.join(', ')})`)
})
