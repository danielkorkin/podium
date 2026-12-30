import type { ReactNode } from 'react'

/** Draws its children over every screen. The web has no native sheets to be over. */
export function OverEverything({ children }: { children: ReactNode; modal?: boolean }) {
  return children
}
