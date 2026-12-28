/** Git read authorization uses stored repository and checkout facts on any API process. */
import { machinePathsEqual, normalizeRepoPath } from '@podium/model'
import { MACHINE_QUERY_KINDS as K } from '@podium/protocol'
import { inferRepoFromRoots } from '../../repo-registry'
import { defineQueryKind, type ForMachineContext, type MayAskInput } from '../machine-queries/kinds'
import { MachineQueryRefused } from '../machine-queries/refusal'

function forbidden(message: string): never {
  throw new MachineQueryRefused('forbidden', message)
}

async function repositoryRoot(cwd: string, ctx: ForMachineContext) {
  const registered = await ctx.store.repos.listRepoPaths(ctx.machineId)
  const repoRoot = inferRepoFromRoots(registered, cwd)
  if (repoRoot !== undefined) return { repoRoot }
  const worktrees = (await ctx.store.checkouts.ofMachine(ctx.machineId)).filter(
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
  if (!root || !worktree) forbidden('root is not a known repository path')
  return { repoRoot: root, worktreeRoot: worktree.path }
}

/** `use` on the machine, and a folder of a repository registered on it. */
async function mayReadCheckout(
  input: Omit<MayAskInput, 'request'> & { readonly request: { readonly cwd: string } },
) {
  if (!(await input.mayUseMachine(input.member, input.machineId))) forbidden('checkout not found')
  await repositoryRoot(input.request.cwd, input)
}

async function withRepositoryRoot<R extends { cwd: string }>(request: R, ctx: ForMachineContext) {
  return { ...request, ...(await repositoryRoot(request.cwd, ctx)) }
}

async function mayAskGitRead(
  input: MayAskInput<typeof K.gitRead> | MayAskInput<typeof K.fileSearch>,
) {
  await mayReadCheckout(input)
  if (
    'op' in input.request &&
    (input.request.op === 'commitFiles' || input.request.op === 'commitDiffFile')
  ) {
    if (!/^[0-9a-f]{7,40}$/.test(input.request.args?.sha ?? '')) {
      throw new MachineQueryRefused(
        'invalid',
        'A commit id must be 7 to 40 hexadecimal characters.',
      )
    }
  }
}

/** The agents' own MCP servers and plugins; a project's are read only for a known repository. */
defineQueryKind({
  kind: K.harnessTools,
  mayAsk: async (input) => {
    if (!(await input.mayUseMachine(input.member, input.machineId)))
      forbidden('You cannot use this machine.')
    if (input.request.cwd !== undefined) await repositoryRoot(input.request.cwd, input)
  },
})
defineQueryKind({
  kind: K.gitRead,
  serverFields: ['repoRoot', 'worktreeRoot'],
  mayAsk: mayAskGitRead,
  forMachine: async (request, ctx) =>
    ctx.member === undefined ? request : await withRepositoryRoot(request, ctx),
})

defineQueryKind({ kind: K.gitState })

defineQueryKind({
  kind: K.fileSearch,
  serverFields: ['repoRoot', 'worktreeRoot'],
  mayAsk: mayAskGitRead,
  forMachine: withRepositoryRoot,
})

// GitHub is read with the machine owner's `gh` login, so `use` on the machine is what allows it.
// Every asker's folder is filled and checked, the server's own included.
for (const kind of [
  K.githubPulls,
  K.githubPull,
  K.githubPullDiff,
  K.githubPullThreads,
  K.githubCheckLog,
  K.githubIssues,
  K.githubIssue,
  K.gitBranches,
]) {
  defineQueryKind({
    kind,
    serverFields: ['repoRoot', 'worktreeRoot'],
    mayAsk: mayReadCheckout,
    forMachine: withRepositoryRoot,
  })
}
