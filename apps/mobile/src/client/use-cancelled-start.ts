import { readSentTasks } from '@podium/client-core/sent-task'
import { NEW_TASK_SENT_KEY } from '@podium/client-core/ui-state'
import type { EffectModel } from '@podium/client-graph/models'
import type { MobxPool } from '@podium/client-graph/pool'
import type { SessionId } from '@podium/model'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useUiState } from './hooks'
import { useMobilePoolProjection } from './mobile-pool'

/** My written rules are still choosing this session's agent (POD-64): the one on its row is only
 *  the default until then, so its screen names none. */
export function useChoosingAgent(id: SessionId | undefined): EffectModel | undefined {
  const read = useCallback(
    (pool: MobxPool) => (id ? pool.sessionObject(id).choosingAgent : undefined),
    [id],
  )
  return useMobilePoolProjection(read, undefined)
}

/**
 * LEAVES A SESSION WHOSE START WAS CANCELLED WHILE ITS AGENT WAS BEING CHOSEN (POD-64), whichever
 * device cancelled it: nothing started, so the session goes. `leave` hears whether this phone's
 * New Task sent it, whose text CancelledStarts gives back. Behind another screen it waits until
 * this one is shown again (the projection pauses there).
 */
export function useLeaveCancelledStart(
  id: SessionId | undefined,
  leave: (sentHere: boolean) => void,
): void {
  const ui = useUiState()
  const choosing = useChoosingAgent(id)
  const [seen, setSeen] = useState<{ id: SessionId; start: EffectModel; sentHere: boolean }>()
  useEffect(() => {
    if (!id || !choosing) return
    // Read now: the record of what was sent goes when the text is back.
    const sentHere = readSentTasks(ui.get(NEW_TASK_SENT_KEY)).some(
      ({ draft }) => draft.createSessionId === id,
    )
    setSeen({ id, start: choosing, sentHere })
  }, [id, choosing, ui])
  const start = seen?.id === id ? seen?.start : undefined
  const readCancelled = useCallback(() => start?.status === 'cancelled', [start])
  const cancelled = useMobilePoolProjection(readCancelled, false)
  const left = useRef<EffectModel | undefined>(undefined)
  useEffect(() => {
    if (!cancelled || !seen || left.current === seen.start) return
    left.current = seen.start
    leave(seen.sentHere)
  }, [cancelled, seen, leave])
}
