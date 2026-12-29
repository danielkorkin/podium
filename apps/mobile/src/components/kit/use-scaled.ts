import { useCallback } from 'react'
import { useWindowDimensions } from 'react-native'
import { LARGE_TEXT_SCALE } from '../../theme/type'

/** Symbols grow with the text beside them, up to twice their size. */
export function useScaled(): (size: number) => number {
  const { fontScale } = useWindowDimensions()
  return useCallback((size) => Math.round(size * Math.min(Math.max(fontScale, 1), 2)), [fontScale])
}

/** True when the text is so large that side by side should become stacked. */
export function useLargeText(): boolean {
  return useWindowDimensions().fontScale >= LARGE_TEXT_SCALE
}
