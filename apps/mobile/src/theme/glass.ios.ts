import { isLiquidGlassAvailable } from 'expo-glass-effect'

/**
 * THE ONE PLACE that decides between Liquid Glass and the solid surface. True on iOS 26 and
 * later. Everything else (`Glass`, the header strip, the tab shell) reads this.
 */
export const liquidGlass: boolean = isLiquidGlassAvailable()
