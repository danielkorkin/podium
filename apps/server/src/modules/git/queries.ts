/** Git read authorization uses stored repository and checkout facts on any API process. */
import { type GitReadOp, MACHINE_QUERY_KINDS as K } from '@podium/protocol'
import { defineQueryKind, type ForMachineContext, type MayAskInput } from '../machine-queries/kinds'
import { MachineQueryRefused } from '../machine-queries/refusal'
import { registeredCheckout } from './registered-checkout'

function forbidden(message: string): never {
  throw new MachineQueryRefused('forbidden', message)
}

async function repositoryRoot(cwd: string, ctx: ForMachineContext) {
  return (
    (await registeredCheckout(ctx.store, ctx.machineId, cwd)) ??
    forbidden('root is not a known repository path')
  )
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

/** The reads a member may ask only about a commit id, never about a name. */
const COMMIT_READS: ReadonlySet<string> = new Set<GitReadOp>([
  'commitFiles',
  'commitDiffFile',
  'mergeBase',
  'sinceFiles',
  'sinceDiffFile',
  'sinceLog',
])

async function mayAskGitRead(
  input: MayAskInput<typeof K.gitRead> | MayAskInput<typeof K.fileSearch>,
) {
  await mayReadCheckout(input)
  if ('op' in input.request && COMMIT_READS.has(input.request.op)) {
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
defineQueryKind({ kind: K.gitOverlap })
defineQueryKind({ kind: K.gitConflict })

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
  K.checkpointList,
  K.checkpointDiff,
]) {
  defineQueryKind({
    kind,
    serverFields: ['repoRoot', 'worktreeRoot'],
    mayAsk: mayReadCheckout,
    forMachine: withRepositoryRoot,
  })
}
