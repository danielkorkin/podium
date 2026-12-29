import { randomUUID } from '@podium/client-core/id'
import { useCommands } from '@podium/client-core/react'
import { CheckpointsView } from '@podium/client-graph/checkpoints-view'
import { heldEffect } from '@podium/client-graph/write/await-effect'
import type { MachineId } from '@podium/model/browser'
import { useEffect, useMemo } from 'react'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { useCheckoutSignal } from '@/lib/use-checkout-signal'

/** The checkpoints of one checkout, open while the component is mounted. `changed`: a restore
 *  ended, so the files may differ; pass a stable function. */
export function useCheckpointsView(
  cwd: string,
  machineId: MachineId | undefined,
  changed: () => void,
): CheckpointsView {
  const refreshSignal = useCheckoutSignal(machineId, cwd)
  const { checkpoints, checkpointDiff, restore } = useCommands().files
  const pool = useWorklistPool()
  const view = useMemo(
    () =>
      new CheckpointsView(cwd, machineId, {
        refreshSignal,
        checkpoints,
        checkpointDiff,
        restore,
        effect: (id) => (pool ? heldEffect(pool, id) : undefined),
        mintId: () => `eff_${randomUUID()}`,
        changed,
      }),
    [refreshSignal, cwd, machineId, checkpoints, checkpointDiff, restore, pool, changed],
  )
  useEffect(() => {
    view.open()
    return () => view.close()
  }, [view])
  return view
}
