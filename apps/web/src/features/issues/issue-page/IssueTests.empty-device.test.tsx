// @vitest-environment happy-dom
/** The task page's tests, on a device that only holds its records. */
import type { IssueTestRun, IssueTestState } from '@podium/model/browser'
import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { IssueViewModel } from '@/app/store'
import { mountOnEmptyDevice, putIssueWithBodies } from '@/test-support/empty-device'
import { IssueTests } from './IssueTests'

vi.mock(
  '@/app/store-worklist-pool',
  async () => (await import('@/test-support/empty-device')).emptyDevicePoolHooks,
)
vi.mock('@podium/client-core/react', async (original) =>
  (await import('@/test-support/empty-device')).emptyDeviceCoreHooks(
    await original<typeof import('@podium/client-core/react')>(),
  ),
)

const AT = '2026-01-01T00:00:00.000Z'
const run = (over: Partial<IssueTestRun> = {}): IssueTestRun => ({
  id: 'run-1',
  outcome: 'passed',
  counts: { passed: 12, failed: 0, skipped: 2 },
  failures: [],
  results: ['junit.xml'],
  commit: 'abcdef0123456789',
  tree: 'f'.repeat(40),
  startedAt: AT,
  endedAt: AT,
  ...over,
})

/** The page of i1; `null` leaves the server with no test state. */
async function show(
  state: Partial<IssueTestState> | null,
  issue: Record<string, unknown> = {},
  command?: { effect: object; result?: object },
) {
  return await mountOnEmptyDevice(
    <IssueTests issue={{ id: 'i1' } as unknown as IssueViewModel} />,
    {
      world: (server) => {
        putIssueWithBodies(server, 'i1', {
          seq: 1,
          repoPath: '/r',
          worktreePath: '/r/.worktrees/i1',
          ...issue,
        })
        const now = new Date().toISOString()
        if (command)
          server.put('effect', 'eff_tests', {
            id: 'eff_tests',
            kind: 'tests.run',
            target: { kind: 'issue', id: 'i1' },
            machineId: 'm1',
            input: { issueId: 'i1' },
            cancelRequested: false,
            result: null,
            createdBy: null,
            createdAt: now,
            updatedAt: now,
            revision: 1,
            ...command,
          } as never)
        if (state)
          server.put('issueTestState', 'i1', { id: 'i1', updatedAt: AT, ...state } as never)
      },
    },
  )
}
const section = () => screen.queryByTestId('issue-tests')?.textContent ?? ''
const badge = () => screen.getByTestId('issue-tests-badge').textContent

describe('the tests of a task', () => {
  it('asks for its own task’s state, and says when no tests ran', async () => {
    const device = await show({})
    expect(device.requestedKeys()).toContain('issueTestState.ofIssue{"issueId":"i1"}')
    expect(badge()).toBe('Tests not run')
    expect(screen.getByRole('button', { name: 'Run tests' })).toBeTruthy()
  })

  it('says nothing for a project that declares no tests', async () => {
    await show(null)
    expect(section()).toBe('')
  })

  it('shows a pass with its counts and the commit it tested', async () => {
    await show({ run: run() })
    expect(badge()).toBe('Passed')
    expect(section()).toContain('12 passed, 2 skipped')
    expect(section()).toContain('abcdef0')
    expect(section()).not.toContain('has changed since')
    expect(section()).toContain('Same code when last checked')
  })

  it('says when the code has changed since', async () => {
    await show({ run: run(), stale: true })
    expect(badge()).toBe('Passed')
    expect(section()).toContain('The code has changed since this run.')
  })

  it('names what failed, five at first', async () => {
    const failures = [1, 2, 3, 4, 5, 6].map((n) => ({ name: `case ${n}`, suite: 'sums' }))
    await show({
      run: run({ outcome: 'failed', failures, counts: { passed: 1, failed: 8, skipped: 0 } }),
    })
    expect(badge()).toBe('Failed')
    expect(section()).not.toContain('case 6')
    fireEvent.click(screen.getByText('3 more failed'))
    expect(section()).toContain('case 6')
    expect(section()).toContain('and 2 more failed')
  })

  it.each([
    [{ outcome: 'failed', failedBy: ['tests'] }, 'Failed', 'ended with exit code 0'],
    [
      { outcome: 'failed', failedBy: ['command'], exitCode: 3 },
      'Failed',
      'No test is reported as failed',
    ],
    [{ outcome: 'incomplete', incomplete: 'none-ran' }, 'No tests ran', 'only skipped ones'],
    [
      { tree: undefined, changed: ['a.ts'], changedCount: 3 },
      'Passed',
      'changed while the tests ran: a.ts and 2 more',
    ],
    [{ tree: undefined }, 'Passed', 'could not check'],
    [{ byAgent: true }, 'Passed', 'Started by an agent'],
  ] as const)('says what limits the result: %j', async (over, word, text) => {
    await show({ run: run(over as Partial<IssueTestRun>) })
    expect(badge()).toBe(word)
    expect(section()).toContain(text)
    if ('tree' in over) expect(section()).not.toContain('Same code when last checked')
  })

  it('never calls an unfinished run a pass', async () => {
    await show({
      run: run({ outcome: 'incomplete', incomplete: 'results-missing', missing: ['junit.xml'] }),
    })
    expect(badge()).toBe('Incomplete')
    expect(section()).toContain('not readable: junit.xml')
  })

  it('shows the commands before they run, and sends the hash that was shown', async () => {
    const hash = 'a'.repeat(64)
    const review = {
      hash,
      commands: {
        copy: [],
        test: { posix: ['bun test'], windows: ['bun test'], results: ['junit.xml'] },
        setupTimeoutSeconds: 600,
        teardownTimeoutSeconds: 120,
      },
      scripts: [],
    }
    const effect = { status: 'failed', error: { code: 'needs-approval', message: 'Waiting.' } }
    const device = await show({}, {}, { effect, result: { review } })
    expect(badge()).toBe('Tests not run')
    fireEvent.click(await screen.findByRole('button', { name: 'Review' }))
    const dialog = await screen.findByTestId('project-commands-review')
    expect(dialog.textContent).toContain('bun test')
    expect(device.commands.runTests).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Allow and run tests' }))
    expect(device.commands.runTests).toHaveBeenCalledWith('i1', hash)
  })

  it('says why nothing ran, even with no result to show', async () => {
    const effect = { status: 'failed', error: { code: 'no-tests', message: 'none' } }
    await show(null, {}, { effect })
    expect(badge()).toBe('Tests not run')
    expect(section()).toContain('names no test command')
  })

  it('keeps the last result while a run is on its way, and can stop it', async () => {
    const device = await show({ run: run() }, {}, { effect: { status: 'running' } })
    expect(badge()).toBe('Passed')
    expect(screen.queryByRole('button', { name: 'Run again' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(device.commands.cancelEffect).toHaveBeenCalledWith('eff_tests')
  })

  it.each([
    ['run-1', true],
    ['run-0', false],
  ])('shows the output of the run it tells, and of no other: %s', async (id, shown) => {
    const failed = run({ outcome: 'failed', exitCode: 1 })
    const result = { run: { ...failed, id }, output: 'boom' }
    await show({ run: failed }, {}, { effect: { status: 'succeeded' }, result })
    expect(section().includes('boom')).toBe(shown)
  })

  it('offers no run without a worktree', async () => {
    await show({ run: run() }, { worktreePath: null })
    expect(screen.queryByRole('button')).toBeNull()
  })
})
