import { useKeyboardHeight } from './useKeyboardHeight'

/**
 * Whether the software keyboard is up — see ./useKeyboardVisible for why the
 * composer needs to know.
 *
 * iOS leaves the LAYOUT viewport at full height when its IME opens and shrinks
 * only the VISUAL one, so the difference between the two is the keyboard.
 */
export function useKeyboardVisible(): boolean {
  return useKeyboardHeight() > 0
}
