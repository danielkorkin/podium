import { describe, expect, it } from 'vitest'
import { isOverlayView, nextBaseView, readRightPanel, rightPanelAllowed } from './shell-state'

describe('desktop shell persistence readers', () => {
  it('accepts only a known right-dock panel', () => {
    expect(readRightPanel('git')).toBe('git')
    expect(readRightPanel('merge-queue')).toBeNull()
    expect(readRightPanel('concertmaster')).toBe('concertmaster')
    const flags = { git: true, messages: true }
    expect(rightPanelAllowed('concertmaster', flags)).toBe(false)
    expect(rightPanelAllowed('concertmaster', { ...flags, concertmaster: true })).toBe(true)
    expect(readRightPanel('unknown')).toBeNull()
  })

  it('gates experimental dock panels independently', () => {
    const features = { git: true, messages: true }
    expect(rightPanelAllowed('files', features)).toBe(true)
    expect(rightPanelAllowed('git', features)).toBe(true)
  })
})

describe('utility overlays layer over a mode (POD-365)', () => {
  it('treats only the utilities as overlays', () => {
    expect(isOverlayView('settings')).toBe(true)
    expect(isOverlayView('usage')).toBe(true)
    expect(isOverlayView('workspace')).toBe(false)
    expect(isOverlayView('issues')).toBe(false)
  })

  it('keeps the mode underneath an overlay so closing returns you where you were', () => {
    // Opening Settings from Tasks must not silently rewrite "where you were" to
    // the workspace, which is what the old hard-coded close did.
    expect(nextBaseView('issues', 'settings')).toBe('issues')
    expect(nextBaseView('issues', 'usage')).toBe('issues')
    expect(nextBaseView('workspace', 'settings')).toBe('workspace')
  })

  it('adopts any non-overlay view as the new base', () => {
    expect(nextBaseView('workspace', 'issues')).toBe('issues')
    expect(nextBaseView('issues', 'workspace')).toBe('workspace')
    expect(nextBaseView('issues', 'workflows')).toBe('workflows')
  })
})
