import { useReplica, useSocketHub } from '@podium/client-core/react'
import {
  type AnswerSignal,
  checkoutRefresh,
  replicaAnswerMachines,
} from '@podium/client-graph/answer-refresh'
import type { MachineId } from '@podium/model'
import { useMemo } from 'react'
import { AppState } from 'react-native'

/** When to read a checkout again: it changed on its machine, or the app came back to the front.
 *  The view model that takes it owns the subscription. */
export function useCheckoutSignal(machineId: MachineId | undefined, path: string): AnswerSignal {
  const hub = useSocketHub()
  const replica = useReplica()
  return useMemo(
    () => (changed) => {
      const stop = checkoutRefresh(hub, replicaAnswerMachines(replica), machineId, path)(changed)
      const state = AppState.addEventListener('change', (next) => {
        if (next === 'active') changed()
      })
      return () => {
        stop()
        state.remove()
      }
    },
    [hub, replica, machineId, path],
  )
}
