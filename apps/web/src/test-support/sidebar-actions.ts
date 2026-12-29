import { act, fireEvent, screen } from '@testing-library/react'

/** The lane's row in the Open/Snoozed/Closed menu, opening the menu if it is shut. */
export function laneItem(lane: 'open' | 'snoozed' | 'closed'): HTMLElement {
  if (!screen.queryByTestId(`work-lane-${lane}`))
    act(() => {
      fireEvent.click(screen.getByTestId('work-lane-switch'))
    })
  return screen.getByTestId(`work-lane-${lane}`)
}

/** The filter's field, asking for it with its key if only the icon shows. */
export function filterField(): HTMLInputElement {
  if (!screen.queryByTestId('work-search-input'))
    act(() => {
      fireEvent.keyDown(window, { key: 'f', metaKey: true })
    })
  return screen.getByTestId('work-search-input') as HTMLInputElement
}

/** Open every "N finished" line. */
export function openFinished(): void {
  for (const toggle of screen.queryAllByTestId('finished-fold-toggle'))
    if (toggle.getAttribute('aria-expanded') === 'false')
      act(() => {
        fireEvent.click(toggle)
      })
}

/** Choose a lane and let the list settle on it. */
export async function pickLane(lane: 'open' | 'snoozed' | 'closed'): Promise<void> {
  const item = laneItem(lane)
  await act(async () => {
    fireEvent.click(item)
  })
}
