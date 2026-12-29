/** The phone's task page names other tasks on the same files (POD-22), on a device that must ask. */
import type { MobxPool } from '@podium/client-graph/pool'
import {
  type EmptyDevice,
  openEmptyDevice,
  putIssueWithBodies,
} from '@podium/client-graph/test-support/empty-device.test.fixture'
import { type IssueOverlapWire, issueOverlapRowId } from '@podium/model'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ pool: null as MobxPool | null }))
vi.mock('../../client/mobile-pool', () => ({
  useMobilePool: () => state.pool,
  useMobilePoolProjection: <T,>(_read: unknown, empty: T) => empty,
}))
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  impactAsync: vi.fn(async () => {}),
}))
const { IssueOverlaps } = await import('./IssueOverlaps')

let device: EmptyDevice | undefined
afterEach(() => {
  cleanup()
  device?.dispose()
  state.pool = null
})

async function show(over: Partial<IssueOverlapWire>, withOther = true) {
  device = await openEmptyDevice({
    world: (server) => {
      putIssueWithBodies(server, 'i1', { seq: 1, repoPath: '/r' })
      if (withOther) putIssueWithBodies(server, 'i2', { seq: 2, repoPath: '/r', title: 'Tides' })
      server.put('issueOverlap', issueOverlapRowId('i1', 'i2'), {
        issueId: 'i1',
        otherIssueId: 'i2',
        files: [{ path: 'src/a.ts' }],
        fileCount: 1,
        generatedCount: 0,
        merge: 'unknown',
        cut: false,
        updatedAt: '2026-01-01T00:00:00.000Z',
        ...over,
      })
    },
  })
  state.pool = device.pool
  const onOpenIssue = vi.fn()
  render(<IssueOverlaps issueId="i1" onOpenIssue={onOpenIssue} />)
  await act(async () => device?.untilIdle())
  return { device, onOpenIssue }
}
const section = () => screen.queryByTestId('issue-overlaps')?.textContent ?? ''

it('names the other task and the files that would conflict, and opens that task', async () => {
  const { device, onOpenIssue } = await show({
    files: [{ path: 'src/a.ts', conflict: true }, { path: 'src/b.ts' }],
    fileCount: 2,
    generatedCount: 1,
    merge: 'conflict',
  })
  expect(device.requestedKeys()).toContain('issueOverlap.ofIssue{"issueId":"i1"}')
  expect(section()).toContain('Would conflict')
  expect(section()).toContain('src/a.ts conflict')
  expect(section()).toContain('and 1 lock or generated file')
  fireEvent.click(screen.getByRole('link', { name: /Tides/ }))
  expect(onOpenIssue).toHaveBeenCalledWith('i2')
})

it('shows three files, and the rest when asked', async () => {
  const files = ['a', 'b', 'c', 'd', 'e'].map((name) => ({ path: `${name}.ts` }))
  await show({ files, fileCount: 60 })
  expect(section()).toContain('Conflicts not checked')
  expect(section()).not.toContain('d.ts')
  fireEvent.click(screen.getByRole('button', { name: '57 more files' }))
  expect(section()).toContain('e.ts')
  expect(section()).toContain('and 55 more files')
})

it('never shows a task this person does not have', async () => {
  const { device } = await show({ merge: 'conflict' }, false)
  // It asked, and was given the overlap; the task it names is what is missing.
  expect(device.requestedKeys()).toContain('issueOverlap.ofIssue{"issueId":"i1"}')
  expect(screen.queryByTestId('issue-overlaps')).toBeNull()
})
