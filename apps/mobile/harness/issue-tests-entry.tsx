/**
 * A TASK'S TEST RESULTS ON THE PHONE (POD-13): the real section over a real pool.
 * `?state=passed|failed|changed|none-ran|not-run`.
 *
 *   cd apps/web && bun x vite --config ../mobile/vite.issue-tests-harness.config.ts
 *   PW_EXEC=<chrome> bun ../mobile/harness/issue-tests-shots.mjs <outDir>
 */
import type { IssueTestRun } from '@podium/model'
import { createRoot } from 'react-dom/client'
import { StyleSheet, Text, View } from 'react-native'
import { IssueTests } from '../src/components/task-detail/IssueTests'
import { color, font, sans, space } from '../src/theme/theme'
import { commandStatusFixture, issueRow } from './command-status-fixture'
import { showPool } from './issue-tests-stubs'

const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString()
const run = (over: Partial<IssueTestRun>): IssueTestRun => ({
  id: 'run-1',
  outcome: 'passed',
  counts: { passed: 214, failed: 0, skipped: 3 },
  failures: [],
  results: ['junit.xml'],
  commit: '4be19c07d2a1',
  tree: 'f'.repeat(40),
  startedAt: ago(5),
  endedAt: ago(4),
  ...over,
})
const STATES: Record<string, { run?: IssueTestRun; stale?: true }> = {
  passed: { run: run({ byAgent: true }) },
  failed: {
    run: run({
      outcome: 'failed',
      failedBy: ['tests', 'command'],
      exitCode: 1,
      counts: { passed: 211, failed: 2, skipped: 3 },
      failures: [
        { name: 'keeps the last reading', suite: 'station/readings.test.ts' },
        { name: 'rounds to one decimal', suite: 'station/format.test.ts' },
      ],
    }),
  },
  changed: {
    stale: true,
    run: run({
      tree: undefined,
      changed: ['src/station/readings.ts'],
      changedCount: 1,
      wrote: ['coverage/', 'test.log'],
    }),
  },
  'none-ran': {
    run: run({
      outcome: 'incomplete',
      incomplete: 'none-ran',
      counts: { passed: 0, failed: 0, skipped: 4 },
    }),
  },
  'not-run': {},
}

const fixture = commandStatusFixture('idle')
const state = STATES[new URLSearchParams(location.search).get('state') ?? 'failed']
fixture.pool.apply({
  type: 'update',
  rows: [
    { kind: 'issue', id: 'task', value: { ...issueRow, stage: 'review', closedReason: undefined } },
    { kind: 'issueTestState', id: 'task', value: { id: 'task', ...state, updatedAt: ago(1) } },
  ],
})
showPool(fixture.pool)

const styles = StyleSheet.create({
  phone: { minHeight: 480, padding: space.lg, gap: space.lg, backgroundColor: color.bg },
  title: { ...sans(600), fontSize: 26, color: color.text },
  meta: { ...sans(400), fontSize: font.small, color: color.textDim },
})
const root = document.getElementById('root')
if (!root) throw new Error('Missing harness root')
createRoot(root).render(
  <View style={styles.phone}>
    <Text style={styles.title}>Search index</Text>
    <Text style={styles.meta}>In review</Text>
    <IssueTests issueId="task" />
  </View>,
)
