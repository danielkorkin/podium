/**
 * WHICH CHECKOUT A PROJECT'S GITHUB SCREENS READ, and what a menu offers for it.
 *
 * A repository can be on several machines. The checkout is the one the caller names: on its
 * machine when it gives one, else at its path. Another machine's checkout never stands in.
 */

import type { IssueViewModel } from '@podium/client-core/replica'
import { here } from '@podium/client-graph/lookup'
import type { MobxPool } from '@podium/client-graph/pool'
import { repositoryScanOf } from '@podium/client-graph/repo-base-branch'
import { checkoutRepositoryId, githubRepositoryFromOrigin } from '@podium/model/browser'

export interface ProjectAddress {
  readonly path: string
  readonly repoId?: string | null
  readonly machineId?: string | null
}

/** Where a project is checked out, and its remote; `origin` is null when it has none. */
export interface ProjectCheckout {
  readonly machineId: string | undefined
  readonly path: string
  readonly name: string
  readonly origin: string | null
}

/** The project's checkout; undefined for a folder no machine reports as a git repository. */
export function projectCheckout(
  pool: MobxPool,
  { path, repoId, machineId }: ProjectAddress,
): ProjectCheckout | undefined {
  // Without a machine the project is known by its path: the screen keeps the machine found here.
  const scan = machineId
    ? here(pool.model('repository', checkoutRepositoryId({ machineId, path })))
    : repoId
      ? repositoryScanOf(pool, repoId, path)
      : undefined
  if (!scan || scan.path !== path) return undefined
  return {
    machineId: scan.machineId,
    path: scan.path,
    name: scan.name,
    origin: scan.originUrl ?? null,
  }
}

/** A task's own project, on the task's machine. */
export function issueCheckout(
  pool: MobxPool,
  issue: Pick<IssueViewModel, 'repoPath' | 'repoId' | 'machineId'>,
): ProjectCheckout | undefined {
  return projectCheckout(pool, {
    path: issue.repoPath,
    repoId: issue.repoId,
    machineId: issue.machineId,
  })
}

const BRANCHES = { tab: 'branches', label: 'Branches' } as const
/** "GitHub issues", never "Issues": Podium's own items are tasks. */
const GITHUB_ENTRIES = [
  { tab: 'pulls', label: 'Pull requests' },
  { tab: 'issues', label: 'GitHub issues' },
  BRANCHES,
] as const

export type ProjectGitHubEntry = (typeof GITHUB_ENTRIES)[number]

/** What a project offers: everything on GitHub, only branches for any other git project. */
export function projectGitHubEntries(
  checkout: ProjectCheckout | undefined,
): readonly ProjectGitHubEntry[] {
  if (!checkout) return []
  return githubRepositoryFromOrigin(checkout.origin) ? GITHUB_ENTRIES : [BRANCHES]
}
