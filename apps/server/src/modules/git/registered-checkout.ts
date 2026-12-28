/** Which registered repository, and which of its linked worktrees, a folder belongs to: from rows. */
import { type MachineId, machinePathsEqual, normalizeRepoPath } from '@podium/model'
import { inferRepoFromRoots } from '../../repo-registry'
import type { SessionStore } from '../../store'

/** `undefined` for a folder outside every repository registered on the machine. */
export async function registeredCheckout(
  store: Pick<SessionStore, 'repos' | 'checkouts'>,
  machineId: MachineId,
  cwd: string,
): Promise<{ repoRoot: string; worktreeRoot?: string } | undefined> {
  const registered = await store.repos.listRepoPaths(machineId)
  const repoRoot = inferRepoFromRoots(registered, cwd)
  if (repoRoot !== undefined) return { repoRoot }
  const worktrees = (await store.checkouts.ofMachine(machineId)).filter(
    (w) => w.kind === 'worktree',
  )
  const path = inferRepoFromRoots(
    worktrees.map((w) => w.path),
    cwd,
  )
  const worktree = worktrees.find(
    (w) => path !== undefined && machinePathsEqual(normalizeRepoPath(w.path), path),
  )
  const root =
    worktree &&
    registered.find((r) =>
      machinePathsEqual(normalizeRepoPath(r), normalizeRepoPath(worktree.root)),
    )
  return root && worktree ? { repoRoot: root, worktreeRoot: worktree.path } : undefined
}
