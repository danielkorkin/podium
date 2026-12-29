import type { ComponentType, ReactNode } from 'react'
import { FullWindowOverlay } from 'react-native-screens'

// `moduleSuffixes` puts `.web` first, so TypeScript reads the web declaration, which has no
// accessibility prop. The native component takes it; type it as such.
const NativeOverlay = FullWindowOverlay as ComponentType<{
  children: ReactNode
  unstable_accessibilityContainerViewIsModal?: boolean
}>

/**
 * Draws its children over every screen and native sheet. VoiceOver must still reach the screen
 * behind, so the overlay does not claim to be modal.
 */
export function OverEverything({ children }: { children: ReactNode }) {
  return (
    <NativeOverlay unstable_accessibilityContainerViewIsModal={false}>{children}</NativeOverlay>
  )
}
