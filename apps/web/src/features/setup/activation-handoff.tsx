import { CheckCircle2, RotateCcw } from 'lucide-react'
import type { JSX } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import type { ShellRestart } from './restart-shell'

/**
 * The last step of every activation that changes what this computer IS: the
 * config is written, and all that remains is for the shell to come back as the
 * thing it now says it is.
 *
 * `idle` — the step is still being filled in.
 * `restarting` — the choice is DURABLE and the restart has been asked for.
 * `restart-required` — durable too, but the shell will not go on its own.
 *
 * Nothing here is a failure state. Once a step reaches `restarting` the user's
 * connection is saved, so the two later phases differ only in who presses the
 * button — which is why neither may be drawn as an error (POD-1292).
 */
export type HandoffPhase = 'idle' | 'restarting' | 'restart-required'

export interface ActivationHandoffState {
  phase: HandoffPhase
  /** True once the choice is durable: the step's own form is finished with. */
  handedOff: boolean
  /**
   * Enter the handoff and ask the shell to restart. `prepare` runs after the
   * phase flips, so bookkeeping that may fail cannot delay the panel or the
   * restart behind it.
   */
  begin: (prepare?: () => Promise<void>) => Promise<void>
}

/**
 * A shell that accepts the request and then simply does not go leaves a spinner
 * that never resolves, which is the same silence as no feedback at all. Give it
 * this long, then hand the user the button.
 */
const RESTART_GRACE_MS = 6_000

export function useActivationHandoff(
  onConfigured: () => Promise<ShellRestart>,
): ActivationHandoffState {
  const [phase, setPhase] = useState<HandoffPhase>('idle')

  useEffect(() => {
    if (phase !== 'restarting') return
    const timer = setTimeout(() => setPhase('restart-required'), RESTART_GRACE_MS)
    return () => clearTimeout(timer)
  }, [phase])

  const begin = useCallback(
    async (prepare?: () => Promise<void>): Promise<void> => {
      setPhase('restarting')
      if (prepare) await prepare()
      if ((await onConfigured()) === 'unavailable') setPhase('restart-required')
    },
    [onConfigured],
  )

  return { phase, handedOff: phase !== 'idle', begin }
}

/**
 * The panel that replaces a finished activation step. It reports a SUCCESS —
 * the connection exists — and the restart is stated as what happens next, not
 * as a fault the user has to work around.
 */
export function ActivationHandoffPanel({
  phase,
  title,
  restartingDetail,
  restartDetail,
  onRestart,
}: {
  phase: Exclude<HandoffPhase, 'idle'>
  title: string
  restartingDetail: string
  restartDetail: string
  onRestart: () => void
}): JSX.Element {
  const waiting = phase === 'restarting'
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-lg border border-success/30 bg-success/8 px-3 py-3"
    >
      <div className="flex items-start gap-2">
        <CheckCircle2 size={16} className="mt-px flex-none text-success" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <strong className="block type-primary font-medium text-text-strong">{title}</strong>
          <p className="mt-0.5 flex items-center gap-1.5 type-secondary text-muted-foreground">
            {waiting && <Spinner className="flex-none" />}
            {waiting ? restartingDetail : restartDetail}
          </p>
        </div>
      </div>
      {!waiting && (
        <Button type="button" className="mt-3" onClick={onRestart}>
          <RotateCcw aria-hidden="true" />
          Restart Podium
        </Button>
      )}
    </div>
  )
}
