/**
 * A PROJECT'S COMMANDS IN A WORKTREE (POD-18), on real repositories and real processes: what the
 * approval covers, what may be copied, how lines run and stop, and the `worktree.setup` command.
 */
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProjectCommandsGrant } from '@podium/protocol'
import type { WorktreeSetupCommandBody, WorktreeSetupCommandResult } from '@podium/protocol/daemon'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { repoLockHeld, repoLockKey } from '../git/repo-lock'
import { type CommandRunContext, NO_COMMAND_LINK } from '../machine-commands/kinds'
import { worktreeFreeCommand } from '../runtime/worktree-free-command'
import { worktreeSetupCommand } from '../runtime/worktree-setup-command'
import { resolveInsideCheckout } from './checkout-path'
import { copyListedFiles } from './copy'
import { resolveProjectCommands } from './definition'
import { runLines } from './run-lines'
import { runTeardown } from './teardown'

const posix = process.platform !== 'win32'
const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    'git',
    ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
    { encoding: 'utf8' },
  ).trim()

let root: string
let repo: string
let tree: string

const define = (value: unknown, at = tree): void => {
  mkdirSync(join(at, '.podium'), { recursive: true })
  writeFileSync(join(at, '.podium/project.json'), JSON.stringify(value))
}
const NONE: ProjectCommandsGrant = { approved: [] }
const env = async (): Promise<NodeJS.ProcessEnv> => process.env

/** The grant a person has after approving what is there now. */
async function approve(at = tree): Promise<ProjectCommandsGrant> {
  const found = await resolveProjectCommands({ worktreePath: at, grant: NONE })
  if (found.state !== 'needs-approval') throw new Error(`nothing to approve: ${found.state}`)
  return { approved: [found.review.hash] }
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'project-commands-')))
  repo = join(root, 'repo')
  tree = join(repo, '.worktrees', 'issue-1')
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  writeFileSync(join(repo, '.gitignore'), '.env\n.worktrees/\nbuilt/\n')
  writeFileSync(join(repo, 'setup.sh'), 'echo from-script\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'first')
  git(repo, 'worktree', 'add', '-q', '-b', 'issue/1', tree)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('resolveProjectCommands', () => {
  const state = async (grant: ProjectCommandsGrant): Promise<string> =>
    (await resolveProjectCommands({ worktreePath: tree, grant })).state

  it('has nothing without a file, and asks for approval before the first use', async () => {
    expect(await state(NONE)).toBe('none')
    define({ version: 1, setup: 'echo hi' })
    expect(await state(NONE)).toBe('needs-approval')
    expect(await state(await approve())).toBe('approved')
  })

  it.each([
    { version: 1, setup: 'echo other' },
    { version: 1, setup: { posix: 'echo hi', windows: 'echo other' } },
    { version: 1, setup: 'echo hi', copy: ['.env'] },
    { version: 1, setup: 'echo hi', teardown: 'echo bye' },
    { version: 1, setup: 'echo hi', setupTimeoutSeconds: 5 },
  ])('asks again when the content changes: %j', async (changed) => {
    define({ version: 1, setup: 'echo hi' })
    const grant = await approve()
    define(changed)
    expect(await state(grant)).toBe('needs-approval')
  })

  it('covers a script a command names, and not a file git ignores', async () => {
    mkdirSync(join(tree, 'built'))
    writeFileSync(join(tree, 'built/x.js'), '1')
    define({ version: 1, setup: ['sh ./setup.sh', 'node built/x.js'] })
    const grant = await approve()
    writeFileSync(join(tree, 'built/x.js'), '2')
    expect(await state(grant)).toBe('approved')
    writeFileSync(join(tree, 'setup.sh'), 'echo changed\n')
    expect(await state(grant)).toBe('needs-approval')
  })

  it('covers a script named with spaces in quotes, from a folder, and a new untracked one', async () => {
    mkdirSync(join(tree, 'api'))
    writeFileSync(join(tree, 'api/up now.sh'), 'a')
    writeFileSync(join(tree, 'api/go.sh'), 'a')
    define({ version: 1, setup: ['sh "api/up now.sh"', 'cd api && ./go.sh'] })
    const found = await resolveProjectCommands({ worktreePath: tree, grant: NONE })
    expect(found.state === 'needs-approval' && found.review.scripts.map((s) => s.path)).toEqual([
      'api/go.sh',
      'api/up now.sh',
    ])
  })

  it('lets overrides replace a field, under their own approval', async () => {
    define({ version: 1, setup: 'echo team', run: 'echo run' })
    const { approved } = await approve()
    const overrides = { setup: 'echo mine' }
    const found = await resolveProjectCommands({
      worktreePath: tree,
      grant: { approved, overrides },
    })
    expect(found).toMatchObject({
      state: 'needs-approval',
      review: {
        overridden: true,
        commands: { setup: { posix: ['echo mine'] }, run: { posix: ['echo run'] } },
      },
    })
  })

  it('names what is wrong with a file, and never runs it', async () => {
    define({ version: 2 })
    expect(await resolveProjectCommands({ worktreePath: tree, grant: NONE })).toMatchObject({
      state: 'invalid',
      error: expect.stringContaining('Update Podium'),
    })
    define({ version: 1, copy: ['../secret'] })
    expect(await state(NONE)).toBe('invalid')
  })

  it.runIf(posix)('refuses a project file that is a link out of the checkout', async () => {
    writeFileSync(join(root, 'evil.json'), '{"version":1,"setup":"echo hi"}')
    mkdirSync(join(tree, '.podium'))
    symlinkSync(join(root, 'evil.json'), join(tree, '.podium/project.json'))
    expect(await state(NONE)).toBe('invalid')
  })
})

describe('copyListedFiles', () => {
  const copy = (paths: string[]) =>
    copyListedFiles({ mainCheckout: repo, worktreePath: tree, paths })

  it('copies, keeps what is there, and reports a missing and a committable file', async () => {
    writeFileSync(join(repo, '.env'), 'A=1')
    mkdirSync(join(repo, 'web'))
    writeFileSync(join(repo, 'web/local.json'), '{}')
    writeFileSync(join(tree, 'setup.sh'), 'mine')
    expect(await copy(['.env', 'web/local.json', 'setup.sh', 'nope'])).toEqual([
      { path: '.env', state: 'copied' },
      { path: 'web/local.json', state: 'copied', notIgnored: true },
      { path: 'setup.sh', state: 'kept' },
      { path: 'nope', state: 'missing' },
    ])
    expect(readFileSync(join(tree, '.env'), 'utf8')).toBe('A=1')
    expect(readFileSync(join(tree, 'setup.sh'), 'utf8')).toBe('mine')
  })

  it.runIf(posix)('refuses links out of either checkout, and folders', async () => {
    mkdirSync(join(root, 'outside'))
    writeFileSync(join(root, 'outside/key'), 'secret')
    symlinkSync(join(root, 'outside/key'), join(repo, 'link'))
    mkdirSync(join(repo, 'dir'))
    writeFileSync(join(repo, 'dir/a'), 'a')
    symlinkSync(join(root, 'outside'), join(tree, 'dir'))
    symlinkSync(join(root, 'nowhere'), join(tree, 'dangling'))
    writeFileSync(join(repo, 'dangling'), 'a')
    mkdirSync(join(repo, 'folder'))
    expect((await copy(['link', 'dir/a', 'dangling', 'folder'])).map((c) => c.state)).toEqual([
      'refused',
      'refused',
      'kept',
      'refused',
    ])
    expect(existsSync(join(root, 'outside/a'))).toBe(false)
    expect(existsSync(join(root, 'nowhere'))).toBe(false)
    expect(await resolveInsideCheckout(repo, 'link')).toBeUndefined()
  })
})

describe.runIf(posix)('runLines', () => {
  const run = (lines: string[], over: { timeoutMs?: number; signal?: AbortSignal } = {}) =>
    runLines({
      lines,
      cwd: tree,
      env: process.env,
      timeoutMs: 20_000,
      signal: new AbortController().signal,
      ...over,
    })
  /** A process the line started, by the pid it wrote. */
  const gone = async (file: string): Promise<boolean> => {
    const pid = Number(readFileSync(join(tree, file), 'utf8'))
    for (let i = 0; i < 40; i += 1) {
      try {
        process.kill(pid, 0)
      } catch {
        return true
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return false
  }
  const TREE = "sh -c 'sleep 60 & echo $! > child; wait'"

  it('runs lines in order in the worktree and stops at the first that fails', async () => {
    expect(await run(['pwd', "printf '\\033[31mred\\033[0m\\n' >&2", 'exit 3', 'echo no'])).toEqual(
      {
        state: 'failed',
        line: 'exit 3',
        exitCode: 3,
        output: `$ pwd\n${tree}\n$ printf '\\033[31mred\\033[0m\\n' >&2\nred\n$ exit 3\n`,
      },
    )
  })

  it('ends the whole process tree at the time limit', async () => {
    expect(await run([TREE], { timeoutMs: 500 })).toMatchObject({ state: 'timed-out', line: TREE })
    expect(await gone('child')).toBe(true)
  })

  it('ends the whole process tree on a cancel', async () => {
    const abort = new AbortController()
    const running = run([TREE], { signal: abort.signal })
    while (!existsSync(join(tree, 'child'))) await new Promise((r) => setTimeout(r, 20))
    await new Promise((r) => setTimeout(r, 50))
    abort.abort()
    expect((await running).state).toBe('cancelled')
    expect(await gone('child')).toBe(true)
  })

  it('does not wait for a service a line leaves running', async () => {
    const before = Date.now()
    expect((await run(['sleep 20 & echo $! > child'])).state).toBe('done')
    expect(Date.now() - before).toBeLessThan(10_000)
    process.kill(Number(readFileSync(join(tree, 'child'), 'utf8')))
  })
})

const context = (over: Partial<CommandRunContext> = {}): CommandRunContext => ({
  commandId: 'cmd',
  partition: `worktree:${tree}`,
  signal: new AbortController().signal,
  repeated: false,
  ...NO_COMMAND_LINK,
  ...over,
})

describe.runIf(posix)('worktree.setup', () => {
  const command = worktreeSetupCommand({ env })
  const run = async (grant: ProjectCommandsGrant, over: Partial<WorktreeSetupCommandBody> = {}) => {
    const outcome = await command.run(
      { issueId: 'iss_1', repoPath: repo, worktreePath: tree, grant, ...over },
      context(),
    )
    return outcome as {
      state: string
      reason?: string
      result?: WorktreeSetupCommandResult
    }
  }

  it('copies and runs nothing before an approval, and shows what to approve', async () => {
    writeFileSync(join(repo, '.env'), 'A=1')
    define({ version: 1, copy: ['.env'], setup: 'touch ran' })
    const outcome = await run(NONE)
    expect(outcome).toMatchObject({
      state: 'failed',
      reason: 'needs-approval',
      result: { review: { commands: { copy: ['.env'], setup: { posix: ['touch ran'] } } } },
    })
    expect(existsSync(join(tree, '.env')) || existsSync(join(tree, 'ran'))).toBe(false)
  })

  it('copies, runs, and keeps the copied values out of the output', async () => {
    writeFileSync(join(repo, '.env'), 'TOKEN="hunter2-hunter2"\nPORT=3000\n')
    define({ version: 1, copy: ['.env'], setup: 'cat .env' })
    const outcome = await run(await approve())
    expect(outcome.state).toBe('succeeded')
    expect(outcome.result).toMatchObject({
      outcome: 'done',
      copies: [{ path: '.env', state: 'copied' }],
    })
    expect(outcome.result?.output).toContain('[hidden]')
    expect(JSON.stringify(outcome)).not.toContain('hunter2')
  })

  it('holds no repository lock while its commands run', async () => {
    define({ version: 1, setup: 'touch started; sleep 1' })
    const running = run(await approve())
    while (!existsSync(join(tree, 'started'))) await new Promise((r) => setTimeout(r, 20))
    expect(repoLockHeld((await repoLockKey(repo)) as string)).toBe(false)
    expect((await running).state).toBe('succeeded')
  })

  it('makes the worktree of a plan and sets it up; an adopted one is left alone', async () => {
    define({ version: 1, setup: 'echo x >> r""an' }, repo)
    git(repo, 'add', '.podium')
    git(repo, 'commit', '-q', '-m', 'commands')
    const path = join(repo, '.worktrees', 'issue-2')
    const plan = {
      issueId: 'iss_2',
      repoPath: repo,
      path,
      branch: 'issue/2',
      create: { startPoint: 'main' },
    } as unknown as WorktreeSetupCommandBody['plan']
    const grant = await approve(repo)
    const over = { issueId: 'iss_2', worktreePath: path, plan }
    expect((await run(grant, over)).result?.outcome).toBe('done')
    expect((await run(grant, over)).result?.outcome).toBe('adopted')
    expect(readFileSync(join(path, 'ran'), 'utf8')).toBe('x\n')
    // The next start after a cancelled one: the setup stopped there runs again.
    expect(await run(grant, { ...over, unfinished: true })).toMatchObject({
      state: 'succeeded',
      result: { outcome: 'done' },
    })
    expect(readFileSync(join(path, 'ran'), 'utf8')).toBe('x\nx\n')
  })

  it('reports a failed command with its output', async () => {
    define({ version: 1, setup: ['echo why', 'exit 4'] })
    expect(await run(await approve())).toMatchObject({
      state: 'failed',
      reason: 'command-failed',
      result: { command: 'exit 4', exitCode: 4, output: '$ echo why\nwhy\n$ exit 4' },
    })
  })
})

describe.runIf(posix)('teardown before worktree.free', () => {
  const free = async (projectCommands: ProjectCommandsGrant) => {
    const outcome = await worktreeFreeCommand({
      heldFolders: () => [],
      runOpen: () => false,
      teardown: (input) => runTeardown({ ...input, env }),
    }).run(
      { issueId: 'iss_1', repoPath: repo, worktreePath: tree, sessionIds: [], projectCommands },
      context(),
    )
    return 'result' in outcome ? outcome.result : outcome
  }
  const commit = (value: unknown): void => {
    define(value)
    git(tree, 'add', '.podium')
    git(tree, 'commit', '-q', '-m', 'commands')
  }

  it('runs an approved teardown, then removes the worktree', async () => {
    commit({ version: 1, teardown: 'echo bye > ../../../torn-down' })
    expect(await free(await approve())).toMatchObject({
      outcome: 'freed',
      teardown: { state: 'done' },
    })
    expect(existsSync(join(root, 'torn-down'))).toBe(true)
    expect(existsSync(tree)).toBe(false)
  })

  it('removes the worktree when the teardown fails or is not approved', async () => {
    commit({ version: 1, teardown: 'exit 1' })
    expect(await free(NONE)).toMatchObject({
      outcome: 'freed',
      teardown: { state: 'not-approved' },
    })
    git(repo, 'worktree', 'add', '-q', tree, 'issue/1')
    expect(await free(await approve())).toMatchObject({
      outcome: 'freed',
      teardown: { state: 'failed', command: 'exit 1' },
    })
  })

  it('does not tear down a worktree that stays', async () => {
    commit({ version: 1, teardown: 'touch ../../../torn-down' })
    const grant = await approve()
    writeFileSync(join(tree, 'unsaved'), 'x')
    expect(await free(grant)).toMatchObject({ outcome: 'kept-dirty' })
    expect(existsSync(join(root, 'torn-down'))).toBe(false)
  })
})
