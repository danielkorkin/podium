// @vitest-environment happy-dom
/** The task page's notice of other tasks on the same files, on a device that only holds its records. */
import { type IssueOverlapWire, issueOverlapRowId } from '@podium/model/browser'
import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { IssueViewModel } from '@/app/store'
import { mountOnEmptyDevice, putIssueWithBodies } from '@/test-support/empty-device'
import { IssueConflictLine, IssueOverlaps } from './IssueOverlaps'

vi.mock(
  '@/app/store-worklist-pool',
  async () => (await import('@/test-support/empty-device')).emptyDevicePoolHooks,
)
vi.mock('@podium/client-core/react', async (original) =>
  (await import('@/test-support/empty-device')).emptyDeviceCoreHooks(
    await original<typeof import('@podium/client-core/react')>(),
  ),
)

const overlap = (over: Record<string, unknown> = {}) =>
  ({
    issueId: 'i1',
    otherIssueId: 'i2',
    files: [{ path: 'src/a.ts' }],
    fileCount: 1,
    generatedCount: 0,
    merge: 'unknown',
    cut: false,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  }) as IssueOverlapWire

/** The page of i1; `null` leaves the server with no overlap. */
async function show(value: IssueOverlapWire | null, withOther = true) {
  const onNavigate = vi.fn()
  const issue = { id: 'i1' } as unknown as IssueViewModel
  const device = await mountOnEmptyDevice(
    <>
      <IssueOverlaps issue={issue} onNavigate={onNavigate} />
      <IssueConflictLine issue={issue} onNavigate={onNavigate} />
    </>,
    {
      world: (server) => {
        putIssueWithBodies(server, 'i1', { seq: 1, repoPath: '/r' })
        if (withOther) putIssueWithBodies(server, 'i2', { seq: 2, repoPath: '/r', title: 'Tides' })
        if (value) server.put('issueOverlap', issueOverlapRowId('i1', 'i2'), value)
      },
    },
  )
  return { device, onNavigate }
}

const section = () => screen.queryByTestId('issue-overlaps')?.textContent ?? ''

describe('other tasks on the same files', () => {
  it('asks for the overlaps of its own task and names the other task and the files', async () => {
    const { device, onNavigate } = await show(
      overlap({
        files: [
          { path: 'src/a.ts', conflict: true },
          { path: 'src/b.ts', conflict: false },
        ],
        fileCount: 2,
        generatedCount: 1,
        merge: 'conflict',
      }),
    )
    expect(device.requestedKeys()).toContain('issueOverlap.ofIssue{"issueId":"i1"}')
    expect(section()).toContain('Tides')
    expect(section()).toContain('Would conflict')
    expect(section()).toContain('src/a.tsconflict')
    expect(section()).toContain('and 1 lock or generated file')
    const line = screen.getByTestId('issue-conflict-line')
    expect(line.textContent).toMatch(/^Would conflict with /)
    fireEvent.click(line.querySelector('button') as HTMLElement)
    expect(onNavigate).toHaveBeenCalledWith('i2')
  })

  it.each([
    ['unknown', 'Conflicts not checked'],
    ['clean', 'No conflict so far'],
  ])('says of a pair that is %s: %s, with no conflict line', async (merge, text) => {
    await show(overlap({ merge }))
    expect(section()).toContain(text)
    expect(screen.queryByTestId('issue-conflict-line')).toBeNull()
  })

  it('says when a task changes too many files to compare', async () => {
    await show(overlap({ files: [], fileCount: 0, cut: true }))
    expect(section()).toContain('Not compared')
    expect(section()).toContain('too many files to compare them all')
  })

  it('shows three files, and the rest when asked', async () => {
    const files = ['a', 'b', 'c', 'd', 'e'].map((name) => ({ path: `${name}.ts` }))
    await show(overlap({ files, fileCount: 60 }))
    expect(section()).not.toContain('d.ts')
    await act(async () => fireEvent.click(screen.getByText('57 more files')))
    expect(section()).toContain('e.ts')
    expect(section()).toContain('and 55 more files')
  })

  it('shows nothing without an overlap', async () => {
    await show(null)
    expect(section()).toBe('')
  })

  it('never shows a task this person does not have', async () => {
    await show(overlap({ merge: 'conflict' }), false)
    expect(section()).toBe('')
    expect(screen.queryByTestId('issue-conflict-line')).toBeNull()
  })
})
