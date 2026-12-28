/**
 * A TASK'S TEST RUN (POD-13), on a real repository and real processes: what a report says, what a
 * run comes to, and when its code is no longer there.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProjectCommandsGrant } from '@podium/protocol'
import { type TestsRunCommandBody, TestsRunCommandResult } from '@podium/protocol/daemon'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readTests } from '../git-watch/probe'
import { type CommandRunContext, NO_COMMAND_LINK } from '../machine-commands/kinds'
import { testsRunCommand } from '../runtime/tests-run-command'
import { resolveProjectCommands } from './definition'
import { readJunit } from './junit'

describe('readJunit', () => {
  it('counts test cases, not the totals a suite states', () => {
    const report = readJunit(
      `<?xml version="1.0"?>
      <!-- <testcase name="no"/> -->
      <testsuites tests="99" failures="42">
        <testsuite name="math &amp; more">
          <testcase name="adds"/>
          <testcase name="a > b" classname="Order"><failure message="expected &lt;1&gt;&#10;at x">trace</failure></testcase>
          <testcase name="later"><skipped/></testcase>
          <testcase name="throws"><error><![CDATA[

  Boom <x>
  at y]]></error><system-out><![CDATA[<testcase name="fake">]]></system-out></testcase>
          <testcase name="off" status="notrun"/>
        </testsuite>
      </testsuites>`,
      50,
    )
    expect(report).toEqual({
      passed: 1,
      failed: 2,
      skipped: 2,
      failures: [
        { name: 'a > b', suite: 'Order', message: 'expected <1>' },
        { name: 'throws', suite: 'math & more', message: 'Boom <x>' },
      ],
    })
  })

  it('counts a suite that failed outside any test, and names no more than asked', () => {
    const xml = `<testsuite name="broken.ts"><error message="cannot load"/><testcase name="x"><failure/></testcase></testsuite>`
    expect(readJunit(xml, 1)).toEqual({
      passed: 0,
      failed: 2,
      skipped: 0,
      failures: [{ name: 'broken.ts', message: 'cannot load' }],
    })
  })

  it.each([
    ['nothing', ''],
    ['other text', 'ok 1 - adds'],
    ['another document', '<html></html>'],
    ['a report cut off between tags', '<testsuite><testcase name="a"/>'],
    ['a report cut off in a tag', '<testsuite><testcase name="a'],
    ['a report cut off in CDATA', '<testsuite><system-out><![CDATA[x'],
    ['declared entities', '<!DOCTYPE x [<!ENTITY a "b">]><testsuite/>'],
    ['tags that do not match', '<testsuite><testcase name="a"></testsuite></testcase>'],
  ])('refuses %s', (_what, xml) => {
    expect(readJunit(xml, 50)).toBeUndefined()
  })
})

const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    'git',
    ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
    { encoding: 'utf8' },
  ).trim()

const PASSING = '<testsuite name="s"><testcase name="a"/><testcase name="b"/></testsuite>'
const FAILING =
  '<testsuite name="s"><testcase name="a"/><testcase name="b"><failure message="no"/></testcase></testsuite>'

describe.skipIf(process.platform === 'win32')('tests.run', () => {
  let root: string
  let repo: string
  let tree: string

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'tests-run-')))
    repo = join(root, 'repo')
    tree = join(repo, '.worktrees', 'issue-1')
    mkdirSync(repo)
    git(repo, 'init', '-q', '-b', 'main')
    writeFileSync(join(repo, '.gitignore'), '.env\n.worktrees/\n')
    writeFileSync(join(repo, 'code.txt'), 'one\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'first')
    git(repo, 'worktree', 'add', '-q', '-b', 'issue/1', tree)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const put = (path: string, text: string): void => writeFileSync(join(tree, path), text)
  /** The project's file, committed. */
  const define = (test: unknown, more: object = {}): void => {
    mkdirSync(join(tree, '.podium'), { recursive: true })
    put('.podium/project.json', JSON.stringify({ version: 1, test, ...more }))
    git(tree, 'add', '.')
    git(tree, 'commit', '-q', '-m', 'define')
  }
  const approve = async (): Promise<ProjectCommandsGrant> => {
    const found = await resolveProjectCommands({ worktreePath: tree, grant: { approved: [] } })
    if (found.state !== 'needs-approval') throw new Error(`nothing to approve: ${found.state}`)
    return { approved: [found.review.hash] }
  }
  const start = async (
    grant: ProjectCommandsGrant,
    opts: { timeoutMs?: number; signal?: AbortSignal } = {},
  ) => {
    const body: TestsRunCommandBody = {
      issueId: 'iss_1',
      repoPath: repo,
      worktreePath: tree,
      grant,
    }
    const context: CommandRunContext = {
      ...NO_COMMAND_LINK,
      commandId: 'cmd_1',
      partition: 'worktree:x',
      signal: opts.signal ?? new AbortController().signal,
      repeated: false,
    }
    const outcome = await testsRunCommand({
      env: async () => process.env,
      ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
    }).run(body, context)
    const result = TestsRunCommandResult.parse('result' in outcome ? (outcome.result ?? {}) : {})
    return {
      state: outcome.state,
      reason: 'reason' in outcome ? outcome.reason : undefined,
      result,
      run: result.run,
    }
  }
  const staleNow = async (run: { tree?: string; results: string[] }) =>
    await readTests()({ cwd: tree } as never, { tree: run.tree ?? '', without: run.results })

  it('runs nothing that is not approved, and shows what to approve', async () => {
    define({ command: 'touch ran', results: 'r.xml' })
    const asked = await start({ approved: [] })
    expect(asked).toMatchObject({ state: 'failed', reason: 'needs-approval', run: undefined })
    expect(asked.result.review?.commands.test?.posix).toEqual(['touch ran'])
    expect(git(tree, 'status', '--porcelain')).toBe('')
  })

  it('says a project without a test command has none, before any approval', async () => {
    mkdirSync(join(tree, '.podium'))
    put('.podium/project.json', JSON.stringify({ version: 1, setup: 'true' }))
    expect(await start({ approved: [] })).toMatchObject({ state: 'failed', reason: 'no-tests' })
    expect(await readTests()({ cwd: tree } as never, undefined)).toEqual({ declared: false })
  })

  it('reports counts, failing names and the commit, and is stale only after a real change', async () => {
    put('good.xml', PASSING)
    put('bad.xml', FAILING)
    define({
      command: 'cp good.xml one.xml; cp bad.xml two.xml; exit 1',
      results: ['one.xml', 'two.xml'],
    })
    const { run, state } = await start(await approve())
    expect(state).toBe('succeeded')
    expect(run).toMatchObject({
      id: 'cmd_1',
      outcome: 'failed',
      counts: { passed: 3, failed: 1, skipped: 0 },
      failures: [{ name: 'b', suite: 's', message: 'no' }],
      exitCode: 1,
      commit: git(tree, 'rev-parse', 'HEAD'),
      uncommitted: false,
    })
    expect(run?.incomplete).toBeUndefined()
    expect(run?.changed).toBeUndefined()
    if (!run) throw new Error('no run')
    // The reports are there and untracked: they are no change of the code.
    expect(await staleNow(run)).toEqual({ declared: true, stale: false })
    put('new.txt', 'x')
    expect(await staleNow(run)).toEqual({ declared: true, stale: true })
    rmSync(join(tree, 'new.txt'))
    expect(await staleNow(run)).toEqual({ declared: true, stale: false })
  })

  it.each([
    ['no test', '<testsuites/>'],
    ['only skipped tests', '<testsuite><testcase name="a"><skipped/></testcase></testsuite>'],
  ])('never calls a report of %s a pass', async (_name, xml) => {
    put('empty.xml', xml)
    define({ command: 'cp empty.xml r.xml', results: 'r.xml' })
    const { run } = await start(await approve())
    expect(run).toMatchObject({ outcome: 'incomplete', incomplete: 'none-ran' })
  })

  it('stays current when the tested files are committed', async () => {
    define('true')
    put('code.txt', 'two\n')
    const { run } = await start(await approve())
    expect(run).toMatchObject({ outcome: 'passed', uncommitted: true })
    expect(run?.counts).toBeUndefined()
    git(tree, 'commit', '-qam', 'the same files')
    expect(await staleNow(run as never)).toEqual({ declared: true, stale: false })
  })

  it('does not take a report left from before the run', async () => {
    put('r.xml', PASSING)
    define({ command: 'true', results: 'r.xml' })
    const { run } = await start(await approve())
    expect(run).toMatchObject({
      outcome: 'incomplete',
      incomplete: 'results-missing',
      missing: ['r.xml'],
    })
    expect(run?.counts).toBeUndefined()
  })

  it('is incomplete when a runner broke off its report, and failed when one names a failure', async () => {
    put('bad.xml', FAILING)
    define({
      command: "cp bad.xml one.xml; printf '<testsuite><testcase' > two.xml; exit 2",
      results: ['one.xml', 'two.xml'],
    })
    expect((await start(await approve())).run).toMatchObject({
      outcome: 'failed',
      incomplete: 'results-missing',
      missing: ['two.xml'],
    })
  })

  it('is no pass when every test passed and the command failed', async () => {
    put('good.xml', PASSING)
    define({ command: 'cp good.xml r.xml; exit 3', results: 'r.xml' })
    expect((await start(await approve())).run).toMatchObject({
      outcome: 'failed',
      exitCode: 3,
      counts: { passed: 2, failed: 0, skipped: 0 },
    })
  })

  it('is incomplete when it runs out of time or is stopped', async () => {
    define('sleep 30')
    const grant = await approve()
    expect((await start(grant, { timeoutMs: 100 })).run).toMatchObject({
      outcome: 'incomplete',
      incomplete: 'timed-out',
    })
    const stop = new AbortController()
    setTimeout(() => stop.abort(), 1500)
    expect((await start(grant, { signal: stop.signal })).run).toMatchObject({
      outcome: 'incomplete',
      incomplete: 'stopped',
    })
  })

  it('names files that changed while the tests ran', async () => {
    define('echo x >> code.txt')
    const { run } = await start(await approve())
    expect(run?.changed).toEqual(['code.txt'])
    expect(await staleNow(run as never)).toEqual({ declared: true, stale: true })
  })

  it('keeps the values of copied files out of what it reports', async () => {
    put('.env', 'TOKEN=supersecretvalue\n')
    put('bad.xml', FAILING.replace('"no"', '"got supersecretvalue"'))
    define({ command: 'cat .env; cp bad.xml r.xml', results: 'r.xml' }, { copy: ['.env'] })
    const { result } = await start(await approve())
    expect(result.run?.failures[0]?.message).toBe('got [hidden]')
    expect(JSON.stringify(result)).not.toContain('supersecretvalue')
  })
})
