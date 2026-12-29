import { createCommands } from '@podium/client-core/commands'
import { asMachineId, asUserId } from '@podium/model'
import '@/test-support/mock-core-store-handle'
/**
 * What the dock's history has to get right (POD-1289).
 *
 * A commit row used to be inert text: proof that an agent had done something,
 * with no way to ask what. So the row unfolds to the files that commit touched,
 * and a file in there opens the same diff sheet the working tree opens — read
 * out of the commit, because `git diff HEAD` answers "nothing changed" about
 * anything already committed, which is the exact case the unfold exists for.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GitPanelView } from './GitPanelView'

const LOG = [
  'abc1234\tabc1234ffff\t2026-08-18T09:00:00+02:00\tAda\tThe collapsed column breathes',
  'def5678\tdef5678aaaa\t2026-08-17T09:00:00+02:00\tAda\tA warning that found nothing',
].join('\n')

const gitStatus = vi.fn(async () => ({
  ok: true,
  output: '## issue/1289-unfold\n M src/live.ts\n',
}))
const gitLog = vi.fn(async () => ({ ok: true, output: `${LOG}\n` }))
const gitCommitFiles = vi.fn(async ({ sha }: { sha: string }) => ({
  ok: true,
  output: sha === 'abc1234ffff' ? 'M\tsrc/a.ts\nA\tsrc/deep/b.ts\n' : 'M\tsrc/other.ts\n',
}))
const gitCommitDiffFile = vi.fn(async ({ path }: { sha: string; path: string }) => ({
  ok: true,
  output: [
    `diff --git a/${path} b/${path}`,
    '@@ -1,2 +1,3 @@',
    ' context',
    '+  const next = 2',
    '',
  ].join('\n'),
}))
const gitDiffFile = vi.fn(async () => ({ ok: true, output: '' }))
const readFileScoped = vi.fn(async () => ({ ok: true, content: '' }))
const checkpoints = vi.fn(
  async (): Promise<unknown> => ({
    checkpoints: [
      { id: '1790000000000-0a1b2c3d', at: '2026-08-18T09:00:00.000Z', reason: 'turn-end' },
    ],
    working: false,
    merging: false,
  }),
)
const checkpointDiff = vi.fn(async ({ path }: { path?: string }) => ({
  files: [
    { path: 'src/later.ts', status: 'D' },
    { path: 'src/live.ts', status: 'M' },
  ],
  total: 2,
  ...(path ? { patch: `diff --git a/${path} b/${path}\n@@ -1 +1 @@\n-now\n+then\n` } : {}),
}))
const restoreFiles = vi.fn(async (_input: unknown) => {})
const uiState = {
  get: (): string | null => null,
  set: (): void => {},
  subscribe: (): (() => void) => () => {},
}

// The fixture pool holds no effect records; how a restore ends is tested on its view model.
vi.mock('@podium/client-graph/write/await-effect', () => ({ heldEffect: () => undefined }))
vi.mock('@/app/store', () => ({
  readFixture: (sel: (s: unknown) => unknown) =>
    sel({
      gitStatus,
      gitLog,
      gitCommitFiles,
      gitCommitDiffFile,
      gitDiffFile,
      readFileScoped,
      checkpoints,
      checkpointDiff,
      restoreFiles,
      uiState,
    }),
}))

afterEach(() => {
  cleanup()
  gitCommitFiles.mockClear()
  gitCommitDiffFile.mockClear()
  gitDiffFile.mockClear()
  restoreFiles.mockClear()
})

const panel = () => render(<GitPanelView cwd="/w/1289" />)
const commitRow = (subject: string): Promise<HTMLElement> =>
  screen.findByRole('button', { name: new RegExp(subject) })

describe('GitPanelView history', () => {
  it('unfolds a commit to its files, and folds it back without asking git twice', async () => {
    panel()
    const row = await commitRow('The collapsed column breathes')
    expect(row.getAttribute('aria-expanded')).toBe('false')

    await userEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('true')
    expect(await screen.findByRole('button', { name: /src\/deep\/b\.ts/ })).toBeTruthy()
    // The other commit is untouched: unfolding is per row, not a mode.
    expect(gitCommitFiles.mock.calls.map((c) => c[0].sha)).toEqual(['abc1234ffff'])
    expect(screen.queryByRole('button', { name: /src\/other\.ts/ })).toBeNull()

    // A sha IS its content, so the answer can never go stale — refolding keeps
    // it and the second look costs nothing.
    await userEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('false')
    await userEvent.click(row)
    await screen.findByRole('button', { name: /src\/deep\/b\.ts/ })
    expect(gitCommitFiles).toHaveBeenCalledTimes(1)
  })

  it('a file under a commit opens the diff sheet, reading from that commit', async () => {
    panel()
    await userEvent.click(await commitRow('A warning that found nothing'))
    await userEvent.click(await screen.findByRole('button', { name: /src\/other\.ts/ }))

    expect(await screen.findByTestId('diff-sheet')).toBeTruthy()
    // The sheet names the commit it is reading, not the branch.
    expect(document.querySelector('.diff-sheet-subject')?.textContent).toBe(
      'A warning that found nothing',
    )
    await waitFor(() => {
      expect(gitCommitDiffFile).toHaveBeenCalledWith(
        expect.objectContaining({ sha: 'def5678aaaa', path: 'src/other.ts', root: '/w/1289' }),
      )
    })
    expect(gitDiffFile).not.toHaveBeenCalled()
  })

  it('says what went wrong on the row that asked, not over the whole panel', async () => {
    gitCommitFiles.mockImplementationOnce(async () => ({ ok: false, output: 'bad object' }))
    panel()
    await userEvent.click(await commitRow('The collapsed column breathes'))
    expect(await screen.findByText('bad object')).toBeTruthy()
    // The working-tree half is untouched by a commit that could not be read.
    expect(screen.getByRole('button', { name: /^modified,.*src\/live\.ts/ })).toBeTruthy()
  })
})

describe('GitPanelView checkpoints', () => {
  it('lists the files a restore deletes before it asks the machine', async () => {
    panel()
    await userEvent.click(await screen.findByRole('button', { name: /After a turn/ }))
    await userEvent.click(await screen.findByRole('button', { name: /Restore all files/ }))
    expect((await screen.findByTestId('restore-deletes')).textContent).toBe('src/later.ts')
    expect(restoreFiles).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Restore all' }))
    await waitFor(() =>
      expect(restoreFiles).toHaveBeenCalledWith(
        expect.objectContaining({ root: '/w/1289', checkpoint: '1790000000000-0a1b2c3d' }),
      ),
    )
  })

  it('offers single files only in a shared checkout', async () => {
    checkpoints.mockImplementation(async () => ({
      checkpoints: [
        { id: '1790000000000-0a1b2c3d', at: '2026-08-18T09:00:00.000Z', reason: 'turn-end' },
      ],
      shared: 'main-checkout',
      working: false,
      merging: false,
    }))
    panel()
    await userEvent.click(await screen.findByRole('button', { name: /After a turn/ }))
    const all = await screen.findByRole('button', { name: /Restore all files/ })
    expect((all as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Restore src/live.ts' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Restore file' }))
    await waitFor(() =>
      expect(restoreFiles).toHaveBeenCalledWith(
        expect.objectContaining({ paths: ['src/live.ts'] }),
      ),
    )
  })

  it('opens what a restore would do to a file in the diff sheet', async () => {
    panel()
    await userEvent.click(await screen.findByRole('button', { name: /After a turn/ }))
    await userEvent.click(await screen.findByRole('button', { name: /^Changes,.*src\/live\.ts/ }))
    expect(await screen.findByTestId('diff-sheet')).toBeTruthy()
    expect(await screen.findByText('then')).toBeTruthy()
    expect(gitDiffFile).not.toHaveBeenCalled()
  })

  it('discards one changed file only after the dialog, without a checkpoint', async () => {
    panel()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Discard changes to src/live.ts' }),
    )
    const confirm = await screen.findByRole('button', { name: 'Discard changes' })
    expect(restoreFiles).not.toHaveBeenCalled()
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false))
    await userEvent.click(confirm)
    await waitFor(() => expect(restoreFiles).toHaveBeenCalledOnce())
    const input = restoreFiles.mock.calls[0]?.[0] as Record<string, unknown>
    expect(input).toMatchObject({ root: '/w/1289', paths: ['src/live.ts'] })
    expect(input).not.toHaveProperty('checkpoint')
  })
})

it('shows the offline sentence immediately through the shipping askMachine commands', async () => {
  const query = vi.fn(async () => ({ ok: false, reason: 'machine-offline', message: 'offline' }))
  const commands = createCommands({
    api: { machineQueries: { ask: { query } } },
    fileMachine: () => asMachineId('laptop'),
    machineName: () => 'laptop',
    userId: asUserId('person'),
    ui: {},
    outbox: {},
    notices: { error: () => {} },
  } as never)
  gitStatus.mockImplementationOnce(() => commands.files.status({ root: '/w/1289' }))
  gitLog.mockImplementationOnce(() => commands.files.log({ root: '/w/1289' }))
  const started = performance.now()
  panel()
  expect(
    await screen.findByText('laptop is offline. Start Podium on it and try again.'),
  ).toBeTruthy()
  expect(performance.now() - started).toBeLessThan(500)
  expect(query.mock.calls).toEqual([
    [
      { machineId: 'laptop', kind: 'git.read', request: { op: 'statusProbe', cwd: '/w/1289' } },
      undefined,
    ],
    [
      { machineId: 'laptop', kind: 'git.read', request: { op: 'logPanel', cwd: '/w/1289' } },
      undefined,
    ],
  ])
})
