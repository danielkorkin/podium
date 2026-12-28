import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { IssueViewModel } from '@/app/store'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { ThemeProvider } from '@/app/theme'
import { IssueTests } from '@/features/issues/issue-page/IssueTests'
import '@/index.css'
import '@/styles.css'

/** A task page's tests. ?case=not-run|approval|running|passed|stale|failed|incomplete|changed|none-ran &theme=light */
const query = new URLSearchParams(location.search)
const which = query.get('case') ?? 'failed'
document.body.style.background = 'var(--background)'
const issue = { id: 't41' } as unknown as IssueViewModel

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const run = (over: Record<string, unknown>) => ({
  id: 'run-1',
  outcome: 'passed',
  counts: { passed: 214, failed: 0, skipped: 3 },
  failures: [],
  results: ['reports/junit.xml'],
  commit: '4be19c07d2a1',
  tree: 'f'.repeat(40),
  startedAt: ago(5),
  endedAt: ago(4),
  ...over,
})
const REVIEW = {
  hash: 'a'.repeat(64),
  commands: {
    copy: [],
    test: { posix: ['bun run test'], windows: ['bun run test'], results: ['reports/junit.xml'] },
    setupTimeoutSeconds: 600,
    teardownTimeoutSeconds: 120,
  },
  scripts: [],
}
const command = (effect: Record<string, unknown>, result?: unknown) => ({
  kind: 'effect' as const,
  id: 'eff_tests',
  value: {
    id: 'eff_tests',
    kind: 'tests.run',
    target: { kind: 'issue', id: 't41' },
    issueId: 't41',
    input: { issueId: 't41' },
    effect: { attempts: 1, ...effect },
    ...(result ? { result } : {}),
    createdAt: ago(1),
    updatedAt: ago(1),
  } as never,
})
const failedRun = run({
  outcome: 'failed',
  counts: { passed: 210, failed: 7, skipped: 0 },
  uncommitted: true,
  failures: [
    {
      suite: 'readings',
      name: 'keeps the last reading when the sensor is away',
      message: 'AssertionError: expected undefined to be 21.4',
    },
    { suite: 'readings', name: 'rounds to one decimal', message: 'expected 21.44 to be 21.4' },
    { suite: 'alerts', name: 'stays quiet at night' },
    { suite: 'alerts', name: 'wakes for a storm' },
    { suite: 'store', name: 'reads an old file' },
    { suite: 'store', name: 'writes once' },
    { suite: 'store', name: 'closes its file' },
  ],
})
const cases: Record<string, { state?: Record<string, unknown>; effect?: unknown }> = {
  'not-run': { state: {} },
  approval: {
    state: {},
    effect: command(
      { status: 'failed', error: { code: 'needs-approval', message: 'needs-approval' } },
      { review: REVIEW },
    ),
  },
  running: { state: { run: run({}), stale: true }, effect: command({ status: 'running' }) },
  passed: { state: { run: run({}) } },
  stale: { state: { run: run({}), stale: true } },
  failed: {
    state: { run: failedRun },
    effect: command(
      { status: 'succeeded' },
      { run: failedRun, output: '7 fail\n210 pass\nRan 217 tests across 31 files.' },
    ),
  },
  changed: {
    state: {
      stale: true,
      run: run({
        tree: undefined,
        changed: ['src/station/readings.ts'],
        changedCount: 1,
        wrote: ['coverage/', 'test.log'],
        byAgent: true,
      }),
    },
  },
  'none-ran': {
    state: {
      run: run({
        outcome: 'incomplete',
        incomplete: 'none-ran',
        counts: { passed: 0, failed: 0, skipped: 4 },
      }),
    },
  },
  incomplete: {
    state: {
      run: run({
        outcome: 'incomplete',
        incomplete: 'timed-out',
        counts: { passed: 96, failed: 0, skipped: 0 },
      }),
    },
  },
}
function Page() {
  const pool = useWorklistPool()
  useState(() => {
    const { state, effect } = cases[which] ?? {}
    pool?.apply({
      type: 'update',
      rows: [
        ...(state
          ? [
              {
                kind: 'issueTestState' as const,
                id: 't41',
                value: { id: 't41', updatedAt: ago(1), ...state } as never,
              },
            ]
          : []),
        ...(effect ? [effect as never] : []),
      ],
    })
  })
  return (
    <main className="mx-auto max-w-[54rem] px-6 pt-10">
      <IssueTests issue={issue} />
    </main>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <ThemeProvider>
    <Page />
  </ThemeProvider>,
)

setTimeout(() => {
  document.documentElement.setAttribute('data-theme', 'podium')
  document.documentElement.classList.toggle('dark', query.get('theme') !== 'light')
}, 100)
