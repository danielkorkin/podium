import { useCommands } from '@podium/client-core/react'
import { CONFIGURE_NOT_CONFIRMED } from '@podium/client-core/values'
import type { EffectModel, SessionModel } from '@podium/client-graph/models'
import { awaitEffect } from '@podium/client-graph/write/await-effect'
import type { PlanModeChoice } from '@podium/model/browser'
import { observer } from 'mobx-react-lite'
import type { JSX } from 'react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useWorklistPool } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import { PlanModeMenu } from '@/lib/PlanModeMenu'

const FAILED = 'Plan mode could not be changed. Try again.'

/** Say why this device's own change was not made. A change that was made shows on the chip. */
function tellShortfall(change: EffectModel): void {
  if (change.status === 'cancelled') return
  if (change.status === 'unknown') {
    toast.error(CONFIGURE_NOT_CONFIRMED)
    return
  }
  const answer = change.result as { reason?: string; detail?: string } | undefined
  if (change.status === 'succeeded' && !answer?.reason) return
  toast.error(answer?.detail ?? change.error?.message ?? FAILED)
}

/**
 * A RUNNING SESSION'S PLAN MODE (POD-120), beside its model. Offered where the session's driver
 * takes it (`configureFields`): a terminal session changes it in its own screen. The machine
 * reports the mode in force, so a plan approved on another device turns this chip off too.
 */
export const SessionPlanControl = observer(function SessionPlanControl({
  session,
}: {
  session: SessionModel
}): JSX.Element | null {
  const configure = useCommands<Trpc>().sessions.configure
  const pool = useWorklistPool()
  // Painted from the pick until its record ends; the record's own patch covers other devices.
  const [asked, setAsked] = useState<PlanModeChoice | null>(null)
  if (session.status !== 'live' || !session.configureFields?.includes('planMode')) return null
  const waiting = session.configureChange?.inFlight
    ? (session.configureChange.input as { planMode?: PlanModeChoice } | undefined)?.planMode
    : undefined
  const pending = asked ?? waiting
  const pick = async (planMode: PlanModeChoice): Promise<void> => {
    setAsked(planMode)
    try {
      const id = await configure(session.sessionId, { planMode })
      if (pool) await awaitEffect(pool, id).then(tellShortfall)
    } catch {
      toast.error(FAILED)
    } finally {
      setAsked(null)
    }
  }
  return (
    <PlanModeMenu
      inSession
      value={pending ?? session.planMode ?? 'off'}
      pending={pending !== undefined}
      onChange={(next) => void pick(next)}
      className="h-7 rounded-[7px] px-2 text-[12px] leading-none text-text-dim transition-colors duration-150 hover:bg-accent hover:text-text-strong focus-visible:outline-2 focus-visible:outline-ring aria-expanded:bg-accent aria-expanded:text-text-strong motion-reduce:transition-none"
    />
  )
})
