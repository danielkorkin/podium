import { useClientRuntime } from '@podium/client-core/react'
import { FLIGHT_DECK_OPEN_TASKS_KEY } from '@podium/client-core/ui-state'
import type { MobxPool } from '@podium/client-graph'
import { LOADING } from '@podium/client-graph/worklist/rollup'
import { worklistView } from '@podium/client-graph/worklist/view-model'
import { useCallback, useRef } from 'react'
import { usePersistedUiState } from '@/lib/use-persisted-ui-state'
import { useWorklistPoolProjection } from './store-worklist-pool'

type Choice = readonly [taskId: string, open: boolean]
/** The newest choices only: an old task falls back to the rule. */
const KEPT = 100

export function readDeckChoices(raw: string | null): readonly Choice[] {
  if (raw === null) return []
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return []
    return value.filter(
      (entry): entry is Choice =>
        Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'boolean',
    )
  } catch {
    return []
  }
}
const writeDeckChoices = (choices: readonly Choice[]): string => JSON.stringify(choices)

/** Two or more agents on the task and the tasks nested in it, at any depth. */
export function hasSeveralAgents(pool: MobxPool, taskId: string): boolean | typeof LOADING {
  const view = worklistView(pool)
  if (view.knownRow(taskId)?.ownFacts.state !== 'ready') return LOADING
  const agents = new Set<string>()
  const queue = [taskId]
  const seen = new Set(queue)
  for (const id of queue) {
    const row = view.knownRow(id)
    if (row === undefined) continue
    for (const agent of row.rosterIds) agents.add(agent)
    if (agents.size > 1) return true
    for (const child of row.visibleDescendantIds)
      if (!seen.has(child)) {
        seen.add(child)
        queue.push(child)
      }
  }
  return false
}

/**
 * Whether the deck is folded to its strip for one task. It opens by itself only
 * for a task with several agents. That answer is taken once, when the task is
 * opened: the column never opens or closes while you read. What you choose is
 * kept for that task on this device.
 */
export function useFlightDeckFold(
  taskId: string | null,
): readonly [collapsed: boolean, setCollapsed: (collapsed: boolean) => void] {
  const { deviceState } = useClientRuntime()
  const [choices] = usePersistedUiState(
    FLIGHT_DECK_OPEN_TASKS_KEY,
    readDeckChoices,
    writeDeckChoices,
  )
  const read = useCallback(
    (pool: MobxPool) => (taskId === null ? LOADING : hasSeveralAgents(pool, taskId)),
    [taskId],
  )
  const several = useWorklistPoolProjection(read, LOADING)
  // The last settled answer stands while the next task is still loading.
  const taken = useRef<{ taskId: string | null; open: boolean }>({ taskId: null, open: false })
  if (taskId !== null && taken.current.taskId !== taskId && several !== LOADING)
    taken.current = { taskId, open: several }

  const setCollapsed = useCallback(
    (collapsed: boolean) => {
      if (taskId === null || !deviceState) return
      const kept = readDeckChoices(deviceState.get(FLIGHT_DECK_OPEN_TASKS_KEY)).filter(
        ([id]) => id !== taskId,
      )
      deviceState.set(
        FLIGHT_DECK_OPEN_TASKS_KEY,
        writeDeckChoices([...kept, [taskId, !collapsed] as const].slice(-KEPT)),
      )
    },
    [taskId, deviceState],
  )
  const chosen = choices.find(([id]) => id === taskId)?.[1]
  return [!(chosen ?? taken.current.open), setCollapsed]
}
