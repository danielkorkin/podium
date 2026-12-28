import { afterEach, describe, expect, it, vi } from 'vitest'
import { keyboardOverlap, readWebOverlap, webKeyboardOverlap } from './useKeyboardHeight'

const frame = (screenY: number, height: number) =>
  ({ endCoordinates: { screenY, height, screenX: 0, width: 393 } }) as never

describe('keyboardOverlap', () => {
  it('reports the intrusion while the keyboard is up', () => {
    // 852pt window, keyboard top at 506 → 346pt of intrusion.
    expect(keyboardOverlap(852, frame(506, 346))).toBe(346)
  })

  it('reports zero for a keyboard parked at the window bottom', () => {
    expect(keyboardOverlap(852, frame(852, 346))).toBe(0)
  })

  it('never exceeds the keyboard frame height mid-slide', () => {
    // A will-change-frame tick can report the resting position early; the
    // overlap is capped by the keyboard's own height.
    expect(keyboardOverlap(852, frame(400, 346))).toBe(346)
  })
})

afterEach(() => vi.unstubAllGlobals())

describe('webKeyboardOverlap', () => {
  const visual = (height: number, offsetTop = 0, scale = 1) => ({ height, offsetTop, scale })

  it('reports what the keyboard hides of a full-screen modal', () => {
    expect(webKeyboardOverlap(874, visual(471))).toBe(403)
    expect(webKeyboardOverlap(874, visual(471, 100))).toBe(303)
  })

  it('believes the document, not innerHeight, which iOS shrinks as the keyboard opens', () => {
    vi.stubGlobal('visualViewport', visual(471))
    vi.stubGlobal('innerHeight', 471)
    const height = vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(812)
    expect(readWebOverlap()).toBe(341)
    height.mockRestore()
  })

  it('ignores the standalone viewport leak and pinch zoom', () => {
    expect(webKeyboardOverlap(874, visual(812))).toBe(0)
    expect(webKeyboardOverlap(874, visual(437, 0, 2))).toBe(0)
  })
})
