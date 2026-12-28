/** A repository with a linked worktree in a temporary folder, for the checkpoint tests (POD-17). */
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { CheckpointRestoreCommandBody, CheckpointRestoreCommandResult } from '@podium/protocol'
import type { CommandRunContext } from '../machine-commands/kinds'
import { type CheckpointDeps, checkpointRestoreCommand, type FolderAgent } from './restore-command'
import { type Checkout, type CheckpointLimits, checkoutOf, takeCheckpoint } from './store'

export const git = (cwd: string, ...argv: string[]): string =>
  execFileSync('git', argv, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@example.com',
    },
  })

export const context = (): CommandRunContext =>
  ({ signal: new AbortController().signal, progress: () => {} }) as unknown as CommandRunContext

export async function checkpointRepo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'podium-checkpoints-')))
  const repo = join(dir, 'repo')
  git(dir, 'init', '-q', '-b', 'main', repo)
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  writeFileSync(join(repo, 'b.txt'), 'bee\n')
  writeFileSync(join(repo, '.gitignore'), 'ignored/\n*.log\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'init')
  const tree = join(repo, '.worktrees', 'x')
  git(repo, 'worktree', 'add', '-q', '-b', 'x', tree)
  const checkout = (await checkoutOf(tree)) as Checkout
  const agents: FolderAgent[] = []
  const deps = (limits?: CheckpointLimits): CheckpointDeps => ({
    agents: () => agents,
    ...(limits ? { limits } : {}),
  })
  return {
    dir,
    repo,
    tree,
    checkout,
    deps,
    agentsAre: (...now: FolderAgent[]) => agents.splice(0, agents.length, ...now),
    remove: () => rmSync(dir, { recursive: true, force: true }),
    put: (path: string, text: string) => {
      mkdirSync(dirname(join(tree, path)), { recursive: true })
      writeFileSync(join(tree, path), text)
    },
    read: (path: string) => readFileSync(join(tree, path), 'utf8'),
    has: (path: string) => existsSync(join(tree, path)),
    drop: (path: string) => rmSync(join(tree, path), { recursive: true }),
    take: async (limits?: CheckpointLimits) =>
      await takeCheckpoint(checkout, {
        reason: 'turn-end',
        sessionId: 's1',
        ...(limits ? { limits } : {}),
      }),
    restore: async (
      body: Partial<CheckpointRestoreCommandBody>,
      limits?: CheckpointLimits,
    ): Promise<{ state: string; reason?: string; result: CheckpointRestoreCommandResult }> => {
      const outcome = await checkpointRestoreCommand(deps(limits)).run(
        { cwd: tree, repoRoot: repo, ...body } as CheckpointRestoreCommandBody,
        context(),
      )
      return {
        state: outcome.state,
        ...('reason' in outcome && outcome.reason ? { reason: outcome.reason } : {}),
        result: ('result' in outcome ? outcome.result : {}) as CheckpointRestoreCommandResult,
      }
    },
  }
}
export type CheckpointRepo = Awaited<ReturnType<typeof checkpointRepo>>
