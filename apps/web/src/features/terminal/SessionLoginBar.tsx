/**
 * "CLAUDE ISN'T LOGGED IN": the bar for a session whose harness runs on the
 * machine's own login and that login is out (`session.condition`). A session
 * on a credential never gets it (POD-7062); its credential's health speaks
 * through the credential notice instead.
 */

import { panelLabel } from '@podium/client-core/values'
import type { AgentKind } from '@podium/model'
import { TriangleAlert } from 'lucide-react'
import type { JSX } from 'react'
import { Button } from '@/components/ui/button'

export function SessionLoginBar({
  agentKind,
  onSignIn,
  busy = false,
  error = null,
}: {
  agentKind: AgentKind
  /** Opens a sign-in terminal. Absent where the pane below already offers it. */
  onSignIn?: (() => void) | undefined
  busy?: boolean
  error?: string | null
}): JSX.Element {
  return (
    <div
      role="status"
      data-testid="session-login-bar"
      className="flex flex-none flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-warning/30 bg-warning/10 px-3 py-2 type-secondary"
    >
      <TriangleAlert size={14} className="flex-none text-warning" aria-hidden="true" />
      <p className="m-0 min-w-0 flex-[1_1_12rem] text-pretty text-foreground">
        <strong className="font-medium text-text-strong">
          {panelLabel(agentKind)} isn&apos;t logged in.
        </strong>{' '}
        Sign in, then carry on here.
      </p>
      {onSignIn && (
        <Button
          type="button"
          size="xs"
          data-testid="session-login-action"
          pending={busy}
          pendingLabel="Opening…"
          onClick={onSignIn}
        >
          Sign in
        </Button>
      )}
      {onSignIn && error && (
        <p role="alert" className="m-0 basis-full text-destructive [overflow-wrap:anywhere]">
          {error}
        </p>
      )}
    </div>
  )
}
