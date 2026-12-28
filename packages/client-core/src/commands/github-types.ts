import type { MachineId } from '@podium/model'
import type { MACHINE_QUERY_KINDS, QueryAnswer } from '@podium/protocol'

type Kinds = typeof MACHINE_QUERY_KINDS

/** The checkout to read in, and a signal that drops the read. */
export interface GitHubReadArgs {
  machineId?: MachineId
  root: string
  signal?: AbortSignal
}

/**
 * A project's GitHub and branches, each read once from its machine. A refusal rejects with a
 * sentence for the person; the screen that asked shows it, so no notice is raised.
 */
export interface GitHubCommands {
  pulls: (
    args: GitHubReadArgs & { state: 'open' | 'merged' | 'closed'; search?: string },
  ) => Promise<QueryAnswer<Kinds['githubPulls']>>
  pull: (args: GitHubReadArgs & { number: number }) => Promise<QueryAnswer<Kinds['githubPull']>>
  pullDiff: (
    args: GitHubReadArgs & { number: number },
  ) => Promise<QueryAnswer<Kinds['githubPullDiff']>>
  issues: (
    args: GitHubReadArgs & { state: 'open' | 'closed'; search?: string },
  ) => Promise<QueryAnswer<Kinds['githubIssues']>>
  issue: (args: GitHubReadArgs & { number: number }) => Promise<QueryAnswer<Kinds['githubIssue']>>
  branches: (args: GitHubReadArgs) => Promise<QueryAnswer<Kinds['gitBranches']>>
}
