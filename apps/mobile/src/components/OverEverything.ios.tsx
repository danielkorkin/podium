import type { ComponentType, ReactNode } from 'react'
import { FullWindowOverlay } from 'react-native-screens'

// `moduleSuffixes` puts `.web` first, so TypeScript reads the web declaration, which has no
// accessibility prop. The native component takes it; type it as such.
const NativeOverlay = FullWindowOverlay as ComponentType<{
  children: ReactNode
  unstable_accessibilityContainerViewIsModal?: boolean
}>

/**
 * Draws its children over every screen and native sheet. VoiceOver still reaches the screen
 * behind, unless `modal` says the children cover it.
 */
export function OverEverything({
  children,
  modal = false,
}: {
  children: ReactNode
  modal?: boolean
}) {
  return (
    <NativeOverlay unstable_accessibilityContainerViewIsModal={modal}>{children}</NativeOverlay>
  )
}
