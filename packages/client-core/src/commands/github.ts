import type { AnyMachineQueryKind, QueryAnswer, QueryRequest } from '@podium/protocol'
import type { PodiumClientApi } from '../api'
import {
  askMachine,
  isMachineQueryError,
  MachineQueryError,
  machineQueryReasonText,
} from '../machine-queries'
import type { CommandDeps } from './context'
import type { GitHubCommands, GitHubReadArgs } from './github-types'

export function createGitHubCommands<TApi extends PodiumClientApi>(
  rt: CommandDeps<TApi>,
): GitHubCommands {
  const ask = async <Q extends AnyMachineQueryKind>(
    kind: Q,
    args: GitHubReadArgs,
    request: QueryRequest<Q>,
    tooLarge?: string,
  ): Promise<QueryAnswer<Q>> => {
    const machine =
      args.machineId ?? rt.fileMachine?.({ kind: 'worktree', root: args.root }) ?? undefined
    if (machine === undefined)
      throw new MachineQueryError('forbidden', 'The machine for this project is unavailable.')
    try {
      return await askMachine(rt.api, kind, machine, request, { signal: args.signal })
    } catch (error) {
      if (!isMachineQueryError(error)) throw error
      throw new MachineQueryError(
        error.reason,
        machineQueryReasonText(error, rt.machineName?.(machine) ?? machine, { tooLarge }) ??
          error.message,
      )
    }
  }
  // The query schemas belong to these requests, not to the always-loaded client root.
  const kinds = async () => (await import('@podium/protocol')).MACHINE_QUERY_KINDS

  return {
    pulls: async (args) =>
      await ask((await kinds()).githubPulls, args, {
        cwd: args.root,
        state: args.state,
        ...(args.search ? { search: args.search } : {}),
      }),
    pull: async (args) =>
      await ask((await kinds()).githubPull, args, { cwd: args.root, number: args.number }),
    pullDiff: async (args) =>
      await ask(
        (await kinds()).githubPullDiff,
        args,
        { cwd: args.root, number: args.number },
        'These changes are too large to show here. Read them on GitHub.',
      ),
    issues: async (args) =>
      await ask((await kinds()).githubIssues, args, {
        cwd: args.root,
        state: args.state,
        ...(args.search ? { search: args.search } : {}),
      }),
    issue: async (args) =>
      await ask((await kinds()).githubIssue, args, { cwd: args.root, number: args.number }),
    branches: async (args) => await ask((await kinds()).gitBranches, args, { cwd: args.root }),
  }
}
