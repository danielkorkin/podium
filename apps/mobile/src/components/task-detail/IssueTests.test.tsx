/** The phone's task page tells the tests in the web page's words, and asks for a run (POD-13). */
import { asUserId } from '@podium/model'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { commandEffect, issueRow } from '../../../harness/command-status-fixture'
import { seedIssueFixtures } from '../../client/issue-fixtures'
import { createMobileTestReplica } from '../../client/test-replica'
import { renderWithMobileStore } from '../../client/test-support'
import { IssueTests } from './IssueTests'

vi.mock('expo-router', () => ({ router: { push: vi.fn() } }))
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  impactAsync: vi.fn(async () => {}),
}))
afterEach(() => cleanup())

const AT = '2026-12-28T10:00:00.000Z'

it('shows the last run, that the code changed since, and the review a run waits for', async () => {
  const replica = createMobileTestReplica()
  seedIssueFixtures(
    replica,
    [{ ...issueRow, worktreePath: '/r/.worktrees/task' }] as never,
    asUserId('user:test'),
  )
  for (const kind of ['sessions', 'messageRecords', 'machines'] as const)
    replica.applySnapshot(kind, [])
  const run = {
    id: 'run-1',
    outcome: 'failed',
    counts: { passed: 3, failed: 1, skipped: 0 },
    failures: [{ name: 'adds', suite: 'sums' }],
    results: ['junit.xml'],
    commit: 'abcdef0123',
    endedAt: AT,
  }
  replica.applySnapshot('issueTestStates', [
    { id: 'task', run, stale: true, updatedAt: AT },
  ] as never)
  replica.finishBootstrap()
  await renderWithMobileStore(<IssueTests issueId="task" />, { replica })
  expect((await screen.findByTestId('issue-tests-badge')).textContent).toBe('Failed')
  const text = () => screen.getByTestId('issue-tests').textContent
  expect(text()).toContain('3 passed, 1 failed')
  expect(text()).toContain('sums › adds')
  expect(text()).toContain('The code has changed since this run.')
  expect(screen.getByRole('button', { name: 'Run again' })).toBeTruthy()

  const review = {
    hash: 'a'.repeat(64),
    commands: {
      copy: [],
      test: { posix: ['bun test'], windows: ['bun test'], results: ['junit.xml'] },
      setupTimeoutSeconds: 600,
      teardownTimeoutSeconds: 120,
    },
    scripts: [],
  }
  await act(async () =>
    replica.applySnapshot('effects', [
      {
        ...commandEffect('failed'),
        kind: 'tests.run',
        effect: { status: 'failed', error: { code: 'needs-approval', message: 'Waiting.' } },
        result: { review },
      },
    ] as never),
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Review' }))
  await waitFor(() => expect(text()).toContain('bun test'))
  expect(screen.getByRole('button', { name: 'Allow and run tests' })).toBeTruthy()
})
