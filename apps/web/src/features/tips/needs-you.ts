import type { MobxPool } from '@podium/client-graph'
import { worklistGroups } from '@podium/client-graph/worklist/groups'
import { worklistView } from '@podium/client-graph/worklist/view-model'

/**
 * Whether any open task on this person's list is waiting for them, by the
 * list's own rule. A tip never competes with that (see `TipEngine.held`).
 */
export function somethingNeedsYou(pool: MobxPool): boolean {
  const groups = worklistGroups(pool)
  const rows = worklistView(pool)
  const asks = (id: string): boolean => {
    const row = rows.knownRow(id)
    return !!row && !row.issue.deferred && row.sectionAsking
  }
  if (groups.pinnedRootIds.some(asks)) return true
  for (const key of groups.rootOpen.keys()) if (groups.rootOpen.lane(key).some(asks)) return true
  return false
}
