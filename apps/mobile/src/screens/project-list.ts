import type { MobxPool } from '@podium/client-graph'
import { omitGone } from '@podium/client-graph/lookup'
import { useMobilePoolProjection } from '../client/mobile-pool'

export interface ProjectEntry {
  readonly id: string
  readonly name: string
}

/** The projects this member can see, by name. Read from the pool; a project has no phone copy. */
function readProjects(pool: MobxPool): readonly ProjectEntry[] {
  const found: ProjectEntry[] = []
  for (const id of pool.tables.repo.keys()) {
    const row = omitGone(pool.row('repo', id)) as { name?: string | null } | symbol | undefined
    if (row && typeof row === 'object') found.push({ id, name: row.name || 'Unnamed project' })
  }
  return found.sort((a, b) => a.name.localeCompare(b.name))
}

const NONE: readonly ProjectEntry[] = []

export function useProjects(): readonly ProjectEntry[] {
  return useMobilePoolProjection(readProjects, NONE)
}
