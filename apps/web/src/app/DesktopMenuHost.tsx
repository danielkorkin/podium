import type { JSX } from 'react'
import { Suspense, useEffect, useState } from 'react'
import { throughRestarts } from '@/lib/chunk-recovery'
import { lazy } from '@/lib/lazy-surface'
import { nativeDesktopBridge } from '@/lib/nativeDesktop'
import { AboutPodium } from './AboutPodium'
import {
  ABOUT_EVENT,
  ADD_PROJECT_EVENT,
  installDesktopMenuHooks,
  openAboutPodium,
  openAddProject,
  sidebarToggleFromEvent,
  TOGGLE_FLIGHT_DECK_EVENT,
} from './desktop-menu'
import { openKeyboardShortcuts } from './keyboard-shortcuts'
import { useNextNeedKey } from './open-need'
import { DesktopCloseTab } from './use-desktop-close-tab'

const RepoScanFlow = lazy(() =>
  throughRestarts(() => import('@/features/setup/RepoScanFlow')).then((module) => ({
    default: module.RepoScanFlow,
  })),
)

export function DesktopMenuHost({
  openSettings,
  toggleFlightDeck,
  toggleRightSidebar,
  goToNextNeed,
}: {
  openSettings: () => void
  toggleFlightDeck: () => void
  toggleRightSidebar: () => void
  goToNextNeed: () => void
}): JSX.Element {
  const [aboutOpen, setAboutOpen] = useState(false)
  const [addProjectOpen, setAddProjectOpen] = useState(false)

  useEffect(() => {
    const onAbout = (): void => setAboutOpen(true)
    const onAdd = (): void => setAddProjectOpen(true)
    window.addEventListener(ABOUT_EVENT, onAbout)
    window.addEventListener(ADD_PROJECT_EVENT, onAdd)
    return () => {
      window.removeEventListener(ABOUT_EVENT, onAbout)
      window.removeEventListener(ADD_PROJECT_EVENT, onAdd)
    }
  }, [])

  useEffect(() => {
    return installDesktopMenuHooks({
      about: openAboutPodium,
      // Podium ADE > Settings… (⌘,). The sheet layers over whichever mode is
      // held, so this is a plain view change, not an event other surfaces
      // listen for.
      settings: openSettings,
      addProject: openAddProject,
      toggleFlightDeck,
      toggleRightSidebar,
      nextNeedsYou: goToNextNeed,
      keyboardShortcuts: openKeyboardShortcuts,
      // Tauri's predefined Undo/Redo items are unsupported outside macOS. The
      // shell owns only the native accelerator; the shared document performs
      // the edit command.
      undo: () => document.execCommand('undo'),
      redo: () => document.execCommand('redo'),
    })
  })

  useNextNeedKey(goToNextNeed)

  useEffect(() => {
    window.addEventListener(TOGGLE_FLIGHT_DECK_EVENT, toggleFlightDeck)
    return () => window.removeEventListener(TOGGLE_FLIGHT_DECK_EVENT, toggleFlightDeck)
  })

  // The native menu owns Cmd/Ctrl+B and Option+Cmd/Ctrl+B on macOS; other
  // desktop shells use keydown. Browser tabs keep their own shortcuts.
  useEffect(() => {
    if (!nativeDesktopBridge()) return
    const onKey = (event: KeyboardEvent): void => {
      const which = sidebarToggleFromEvent(event)
      if (!which) return
      event.preventDefault()
      if (which === 'flight-deck') toggleFlightDeck()
      else toggleRightSidebar()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <>
      <DesktopCloseTab />
      <AboutPodium open={aboutOpen} onClose={() => setAboutOpen(false)} />
      {addProjectOpen && (
        <Suspense fallback={null}>
          <RepoScanFlow
            onClose={() => setAddProjectOpen(false)}
            onDone={() => setAddProjectOpen(false)}
          />
        </Suspense>
      )}
    </>
  )
}
