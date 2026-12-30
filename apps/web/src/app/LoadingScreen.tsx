import type { JSX } from 'react'
import { LoadingState } from '@/components/ui/states'
import { AsciiWordmark } from '@/features/setup/podium-wordmark'

/**
 * The cold-start splash, rendered by every boot gate that used to render NOTHING:
 * LoginGate and SetupGate's network round-trips, AppShell's replica open, and
 * AppBody's enrichment wait (POD-1249). The wordmark stands still and paints with
 * the first frame, so the gates hand over without a flicker.
 */
export function LoadingScreen(): JSX.Element {
  return (
    <div className="app-loading">
      <AsciiWordmark color="var(--text-strong)" />
      <LoadingState inline />
    </div>
  )
}
