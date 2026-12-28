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
import { plainOutput } from './run-lines'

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
      stated: false,
    })
  })

  it('counts a suite that failed outside any test, and names no more than asked', () => {
    const xml = `<testsuite name="broken.ts"><error message="cannot load"/><testcase name="x"><failure/></testcase></testsuite>`
    expect(readJunit(xml, 1)).toEqual({
      passed: 0,
      failed: 2,
      skipped: 0,
      failures: [{ name: 'broken.ts', message: 'cannot load' }],
      stated: false,
    })
  })

  it('keeps what a redrawn line shows last', () => {
    expect(plainOutput('a\r\nb\n10%\r50%\rdone\nend\r\n\r')).toBe('a\nb\ndone\nend\n')
  })

  it('reads a large report without holding up the machine', () => {
    const one = `<testcase classname="a.test.ts" name="does it"><system-out>${'a log line\n'.repeat(40)}</system-out></testcase>`
    const bad = `<testcase name="bad"><failure>${'x'.repeat(60_000)}</failure></testcase>`
    const suites = '<testsuite>'.repeat(61)
    const xml = `<testsuite name="top">${suites}${one.repeat(28_000)}${bad.repeat(50)}${suites.replaceAll('<', '</')}</testsuite>`
    expect(xml.length).toBeGreaterThan(16 * 1024 * 1024)
    const start = performance.now()
    const report = readJunit(xml, 50)
    // About 20 ms alone; a scan that is not linear takes minutes.
    expect(performance.now() - start).toBeLessThan(2_000)
    expect(report).toMatchObject({ passed: 28_000, failed: 50 })
    expect(report?.failures[0]).toMatchObject({ name: 'bad', suite: 'top' })
  })

  it('refuses a report that is too deep or too long, and one that declares entities', () => {
    const deep = '<testsuite>'.repeat(70) + '</testsuite>'.repeat(70)
    expect(readJunit(deep, 5)).toBeUndefined()
    const many = `<testsuite>${'<testcase name="a"/>'.repeat(200_001)}</testsuite>`
    expect(readJunit(many, 5)).toBeUndefined()
    const bomb = '<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><testsuite>&a;</testsuite>'
    expect(readJunit(bomb, 5)).toBeUndefined()
  })

  it('shows texts as visible characters, and hides a value before it cuts them', () => {
    const secret = 'supersecretvalue'
    const xml = `<testsuite><testcase name="a&#x202e;b&#x1b;[31mc"><failure message="${'x'.repeat(290)}${secret}"/></testcase></testsuite>`
    const failure = readJunit(xml, 5, (text) => text.replaceAll(secret, '[hidden]'))?.failures[0]
    expect(failure?.name).toBe('a⟨U+202E⟩bc')
    expect(failure?.message).toMatch(/x\[hidden\]$/u)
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
    opts: { timeoutMs?: number; signal?: AbortSignal; wrote?: string[] } = {},
  ) => {
    const body: TestsRunCommandBody = {
      issueId: 'iss_1',
      repoPath: repo,
      worktreePath: tree,
      grant,
      ...(opts.wrote ? { wrote: opts.wrote } : {}),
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

  it('names a source file that changed while the tests ran, and is sure of no state after', async () => {
    define('echo x >> code.txt')
    const { run } = await start(await approve())
    expect(run).toMatchObject({ changed: ['code.txt'], changedCount: 1 })
    // Nothing to compare later: putting the file back does not make the result hold.
    expect(run?.tree).toBeUndefined()
  })

  it('takes an untracked file that was there for code, not for output', async () => {
    define('echo x >> draft.txt')
    put('draft.txt', 'mine\n')
    const { run } = await start(await approve())
    expect(run).toMatchObject({ changed: ['draft.txt'] })
    expect(run?.wrote).toBeUndefined()
  })

  it('writes logs and reports, and runs again unasked, without making its result stale', async () => {
    put('good.xml', PASSING)
    put('check.sh', 'cp good.xml r.xml; date >> test.log; mkdir -p cov/a; date >> cov/a/1; exit 0')
    define({ command: 'sh check.sh', results: 'r.xml' })
    const grant = await approve()
    const first = (await start(grant)).run
    expect(first).toMatchObject({ outcome: 'passed', wrote: ['cov/', 'test.log'] })
    expect(first?.changed).toBeUndefined()
    expect(await staleNow(first as never)).toEqual({ declared: true, stale: false })
    const second = (await start(grant, { wrote: first?.wrote ?? [] })).run
    expect(second).toMatchObject({ outcome: 'passed', wrote: ['cov/', 'test.log'] })
    expect(second?.changed).toBeUndefined()
    expect(await staleNow(second as never)).toEqual({ declared: true, stale: false })
    // Once git tracks it, it is code.
    git(tree, 'add', 'test.log')
    expect((await start(grant, { wrote: second?.wrote ?? [] })).run?.changed).toEqual(['test.log'])
  })

  it('sees a change of a file too large to read', async () => {
    define('true')
    const { run } = await start(await approve())
    writeFileSync(join(tree, 'big.bin'), Buffer.alloc(60 * 1024 * 1024))
    expect(await staleNow(run as never)).toEqual({ declared: true, stale: true })
  })

  it.each([
    ['exit 0 and a failure in the file', FAILING, 0, ['tests']],
    ['a clean file and exit 3', PASSING, 3, ['command']],
    [
      'totals that no case explains',
      '<testsuite errors="1"><testcase name="a"/></testsuite>',
      0,
      ['totals'],
    ],
    ['no tests and exit 3', '<testsuites/>', 3, ['command']],
  ])('says what made it fail: %s', async (_name, xml, code, failedBy) => {
    put('made.xml', xml)
    define({ command: `cp made.xml r.xml; exit ${code}`, results: 'r.xml' })
    expect((await start(await approve())).run).toMatchObject({ outcome: 'failed', failedBy })
  })

  it.each([
    ['a link that leads outside', 'ln -s "$OUTSIDE" r.xml'],
    ['a pipe', 'mkfifo r.xml'],
    ['a folder', 'mkdir r.xml'],
  ])('reads no result from %s', async (_name, command) => {
    const outside = join(repo, '..', 'outside.xml')
    writeFileSync(outside, PASSING)
    define({ command: command.replace('$OUTSIDE', outside), results: 'r.xml' })
    expect((await start(await approve())).run).toMatchObject({
      outcome: 'incomplete',
      missing: ['r.xml'],
    })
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
