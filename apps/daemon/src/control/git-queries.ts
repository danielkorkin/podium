/** Read-only git operations and path ranking run on the machine that owns the checkout. */
import { MACHINE_QUERY_KINDS as K, type QueryParsedRequest } from '@podium/protocol'
import { answerCheckpointDiff, answerCheckpointList } from '../checkpoints/restore-command'
import { readConflictNow } from '../git/conflict-facts'
import { runGit } from '../git/run-git'
import { readGitBranches } from '../git-branches'
import { compareCommits, readWorktreeChanges } from '../git-watch/overlap'
import { answerGitState, readConflict, readTests } from '../git-watch/probe'
import {
  readGitHubCheckLog,
  readGitHubIssue,
  readGitHubIssues,
  readGitHubPull,
  readGitHubPullDiff,
  readGitHubPulls,
  readGitHubPullThreads,
} from '../github-read'
import { QueryFailure, registerQueryKind } from '../machine-queries/kinds'
import { PathIndex, rankPaths } from '../path-search'
import { localRepoOp } from '../repo-op-exec'
import { checkRepoOpRoot } from '../repo-root-check'

type Root = { cwd: string; repoRoot?: string | undefined; worktreeRoot?: string | undefined }

/** The folder git may run in, or the refusal. The server's own reads name no `repoRoot`. */
async function checkedRoot(request: Root) {
  if (request.repoRoot === undefined) return { ok: true as const, cwd: request.cwd }
  return await checkRepoOpRoot({ ...request, repoRoot: request.repoRoot })
}

async function checkedRead(request: QueryParsedRequest<typeof K.gitRead>, signal: AbortSignal) {
  const checked = await checkedRoot(request)
  if (!checked.ok) return { ok: false, output: checked.error }
  return await localRepoOp(request.op, checked.cwd, request.args, signal)
}

async function allowedFolder(request: Root): Promise<string> {
  const checked = await checkedRoot(request)
  if (!checked.ok) throw new QueryFailure(checked.error, 'forbidden')
  return checked.cwd
}

registerQueryKind(K.gitRead, (request, ctx) => checkedRead(request, ctx.signal))
registerQueryKind(K.gitState, (request, ctx) =>
  answerGitState(
    request,
    {
      repoOp: (op, cwd, args) =>
        localRepoOp(op as QueryParsedRequest<typeof K.gitRead>['op'], cwd, args, ctx.signal),
    },
    async (target, state) => await readWorktreeChanges(target, state.dirtyFiles > 0, ctx.signal),
    readTests(ctx.signal),
    readConflict,
  ),
)
registerQueryKind(
  K.gitOverlap,
  async (request, { signal }) => await compareCommits(request, signal),
)
registerQueryKind(K.gitConflict, async (request) => await readConflictNow(runGit, request.cwd))

// A burst of typing reads ls-files once. No timer or background work while idle.
const paths = new PathIndex()
registerQueryKind(K.fileSearch, async (request, ctx) => {
  const listed = await paths.paths({ root: request.cwd }, () =>
    checkedRead({ ...request, op: 'lsFiles' }, ctx.signal),
  )
  return { paths: rankPaths(listed, request.query.trim(), request.limit).map((hit) => hit.path) }
})

registerQueryKind(K.gitBranches, async (request, { signal }) =>
  readGitBranches(await allowedFolder(request), signal),
)
registerQueryKind(K.githubPulls, async (request, { signal }) =>
  readGitHubPulls(request, { cwd: await allowedFolder(request), signal }),
)
registerQueryKind(K.githubPull, async (request, { signal }) =>
  readGitHubPull(request.number, { cwd: await allowedFolder(request), signal }),
)
registerQueryKind(K.githubPullDiff, async (request, { signal }) =>
  readGitHubPullDiff(request.number, { cwd: await allowedFolder(request), signal }),
)
registerQueryKind(K.githubPullThreads, async (request, { signal }) =>
  readGitHubPullThreads(request.number, { cwd: await allowedFolder(request), signal }),
)
registerQueryKind(K.githubCheckLog, async (request, { signal }) =>
  readGitHubCheckLog(request.job, { cwd: await allowedFolder(request), signal }),
)
registerQueryKind(K.githubIssues, async (request, { signal }) =>
  readGitHubIssues(request, { cwd: await allowedFolder(request), signal }),
)
registerQueryKind(K.githubIssue, async (request, { signal }) =>
  readGitHubIssue(request.number, { cwd: await allowedFolder(request), signal }),
)
registerQueryKind(K.checkpointList, async (request, { checkpoints }) =>
  answerCheckpointList(await allowedFolder(request), checkpoints ?? { agents: () => [] }),
)
registerQueryKind(K.checkpointDiff, async (request, { signal }) =>
  answerCheckpointDiff(
    await allowedFolder(request),
    request,
    K.checkpointDiff.maxAnswerBytes,
    signal,
  ),
)
