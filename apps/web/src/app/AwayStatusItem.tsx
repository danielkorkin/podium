import { useCommands } from '@podium/client-core/react'
import type { JSX } from 'react'
import { useMyAwayMode } from '@/lib/my-preferences'
import type { Trpc } from './trpc'

/**
 * AWAY MODE IS ON (POD-121): Podium accepts prompts for me and an overseer keeps my sessions
 * going. Every window of mine says so while it lasts, and one press ends it: coming back is the
 * moment it must be easy to see and to stop. Nothing while it is off.
 */
export function AwayStatusItem(): JSX.Element | null {
  const away = useMyAwayMode()
  const setPreferences = useCommands<Trpc>().preferences.setPreferences
  if (!away) return null
  return (
    <button
      type="button"
      className="status-strip-update"
      data-testid="away-status"
      title="Podium accepts recommended options for you, and an overseer keeps your sessions working. Click when you are back."
      onClick={() => void setPreferences({ 'away.enabled': false })}
    >
      <span
        className="status-strip-update-dot status-strip-update-dot-attention"
        aria-hidden="true"
      />
      Away mode on · I’m back
    </button>
  )
}
