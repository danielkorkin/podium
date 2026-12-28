// @vitest-environment happy-dom
/**
 * POD-8015 — THE ISSUE PAGE'S MACHINE COMMAND STRIP, ON AN EMPTY DEVICE.
 *
 * A worktree removal's effect record arrives with the device's first download; the strip shows
 * it in its declared words, offers Cancel while it waits, and keeps "Remove worktree" disabled
 * until it has ended. A closed issue with a worktree and no removal offers "Remove worktree".
 */
import { defineCommandStatus } from '@podium/protocol/command-status'
import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { IssueViewModel } from '@/app/store'
import { mountOnEmptyDevice, putIssueWithBodies } from '@/test-support/empty-device'
import type { CollectionServer } from '../../../../../../packages/sync/src/conformance/collection-server'
import { CommandStatusStrip } from './CommandStatusStrip'

vi.mock(
  '@/app/store-worklist-pool',
  async () => (await import('@/test-support/empty-device')).emptyDevicePoolHooks,
)
vi.mock('@podium/client-core/react', async (original) =>
  (await import('@/test-support/empty-device')).emptyDeviceCoreHooks(
    await original<typeof import('@podium/client-core/react')>(),
  ),
)

/** A test kind with declared steps (POD-8017): no real kind declares steps yet. */
const INSTALL = defineCommandStatus({
  kind: 'test.install',
  title: 'Install the tool',
  running: 'Installing the tool',
  cancel: 'never',
  stages: { downloading: 'Downloading the installer', verifying: 'Checking the installed version' },
  reasons: {},
})

const ID = 'i1'
const WORKTREE = '/r/.worktrees/issue-i1'

/** The issue as the page hands it to the strip: closed, with its own worktree. */
const issue = {
  id: ID,
  stage: 'done',
  closedReason: 'completed',
  deletedAt: null,
  worktreePath: WORKTREE,
  repoPath: '/r',
} as unknown as IssueViewModel

function world(server: CollectionServer, removal: boolean): void {
  const now = new Date().toISOString()
  putIssueWithBodies(server, ID, {
    seq: 1,
    stage: 'done',
    closedReason: 'completed',
    repoPath: '/r',
    worktreePath: WORKTREE,
  })
  if (!removal) return
  server.put('effect', 'eff_free', {
    id: 'eff_free',
    kind: 'worktree.free',
    target: { kind: 'issue', id: ID },
    machineId: 'm1',
    input: { issueId: ID, worktreePath: WORKTREE },
    cancelRequested: false,
    effect: { status: 'pending' },
    createdBy: null,
    createdAt: now,
    updatedAt: now,
    revision: 1,
  })
}

function runningInstall(server: CollectionServer, stage: string): void {
  const now = new Date().toISOString()
  world(server, false)
  server.put('effect', 'eff_install', {
    id: 'eff_install',
    kind: INSTALL.kind,
    target: { kind: 'issue', id: ID },
    machineId: 'm1',
    input: {},
    cancelRequested: false,
    effect: { status: 'running', stage },
    createdBy: null,
    createdAt: now,
    updatedAt: now,
    revision: 3,
  })
}

/** A rebase or merge of an open issue that ended failed, for `code`. */
function stopped(
  server: CollectionServer,
  kind: string,
  code: string,
  handedOver?: { sessionId: string; at: string },
): void {
  const now = new Date().toISOString()
  putIssueWithBodies(server, ID, {
    seq: 1,
    stage: 'review',
    repoPath: '/r',
    worktreePath: WORKTREE,
  })
  server.put('effect', 'eff_stopped', {
    id: 'eff_stopped',
    kind,
    target: { kind: 'issue', id: ID },
    machineId: 'm1',
    input: {},
    cancelRequested: false,
    effect: { status: 'failed', attempts: 1, error: { code, message: code } },
    result: {
      ...(handedOver ? { handedOver } : {}),
      output: 'CONFLICT (content): Merge conflict in src/a.ts',
      conflict: {
        files: ['src/a.ts', 'src/b.ts'],
        fileCount: 2,
        ours: [],
        oursCount: 0,
        theirs: [],
        theirsCount: 0,
      },
    },
    createdBy: null,
    createdAt: now,
    updatedAt: now,
    revision: 2,
  })
}
const open = { ...issue, stage: 'review', closedReason: null } as unknown as IssueViewModel

describe('a rebase or merge that stopped on a conflict (POD-14)', () => {
  it.each([
    'issue.rebase',
    'issue.merge',
  ])('%s names the files and hands them to an agent once', async (kind) => {
    const mounted = await mountOnEmptyDevice(<CommandStatusStrip issue={open} />, {
      world: (server) => stopped(server, kind, 'conflict'),
    })
    const strip = await screen.findByTestId('command-status-strip')
    expect(strip.textContent).toContain('src/a.ts\nsrc/b.ts')
    const button = screen.getByRole('button', { name: 'Resolve with agent' })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(mounted.commands.resolveConflict.mock.calls).toEqual([[ID, 'eff_stopped']])
  })

  it('says on every device that an agent has it, and offers nothing more', async () => {
    await mountOnEmptyDevice(<CommandStatusStrip issue={open} />, {
      world: (server) =>
        stopped(server, 'issue.merge', 'conflict', {
          sessionId: 'someone-elses',
          at: '2026-12-28T10:00:00.000Z',
        }),
    })
    expect((await screen.findByTestId('command-status-strip')).textContent).toContain(
      'Handed to an agent',
    )
    expect(screen.queryByRole('button', { name: 'Resolve with agent' })).toBeNull()
  })

  it('offers it again after a refusal', async () => {
    const mounted = await mountOnEmptyDevice(<CommandStatusStrip issue={open} />, {
      world: (server) => stopped(server, 'issue.rebase', 'conflict'),
    })
    const button = await screen.findByRole('button', { name: 'Resolve with agent' })
    mounted.commands.resolveConflict.mockRejectedValueOnce(new Error('no'))
    fireEvent.click(button)
    await vi.waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    expect(button.textContent).toBe('Resolve with agent')
  })

  it.each([
    ['another end', open, 'dirty'],
    ['a closed task', issue, 'conflict'],
    ['a task without its worktree', { ...open, worktreePath: null } as IssueViewModel, 'conflict'],
  ])('is not offered for %s', async (_name, shown, code) => {
    await mountOnEmptyDevice(<CommandStatusStrip issue={shown} />, {
      world: (server) => stopped(server, 'issue.rebase', code),
    })
    await screen.findByTestId('command-status-strip')
    expect(screen.queryByRole('button', { name: 'Resolve with agent' })).toBeNull()
  })
})

describe('the machine command strip', () => {
  it('shows the declared text of the step a running command is at (POD-8017)', async () => {
    await mountOnEmptyDevice(<CommandStatusStrip issue={issue} />, {
      world: (server) => runningInstall(server, 'downloading'),
    })
    const strip = await screen.findByTestId('command-status-strip')
    expect(strip.textContent).toContain('Install the tool')
    expect(strip.textContent).toContain('Downloading the installer')
  })

  it('shows a step its reader does not know by its name (POD-8017)', async () => {
    await mountOnEmptyDevice(<CommandStatusStrip issue={issue} />, {
      world: (server) => runningInstall(server, 'unpacking'),
    })
    const strip = await screen.findByTestId('command-status-strip')
    expect(strip.textContent).toContain('Installing the tool (unpacking)')
  })

  it('shows a waiting removal with Cancel; Remove worktree waits for it', async () => {
    const mounted = await mountOnEmptyDevice(<CommandStatusStrip issue={issue} />, {
      world: (server) => world(server, true),
    })
    const strip = await screen.findByTestId('command-status-strip')
    expect(strip.textContent).toContain('Remove worktree')
    expect(strip.textContent).toMatch(/Waiting for|Queued on/)
    const remove = screen.getByRole('button', { name: 'Remove worktree' })
    expect((remove as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(mounted.commands.cancelEffect).toHaveBeenCalledWith('eff_free')
  })

  it('offers Remove worktree on a closed issue with a worktree and asks for it', async () => {
    const mounted = await mountOnEmptyDevice(<CommandStatusStrip issue={issue} />, {
      world: (server) => world(server, false),
    })
    const remove = await screen.findByRole('button', { name: 'Remove worktree' })
    expect((remove as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(remove)
    expect(mounted.commands.removeWorktree).toHaveBeenCalledWith(ID)
  })

  describe('a project’s setup (POD-18)', () => {
    const OPEN = { ...issue, stage: 'in_progress', closedReason: null } as unknown as IssueViewModel
    const HASH = 'a'.repeat(64)
    const setup = (server: CollectionServer, effect: object, result: object): void => {
      const now = new Date().toISOString()
      putIssueWithBodies(server, ID, {
        seq: 1,
        stage: 'in_progress',
        repoPath: '/r',
        worktreePath: WORKTREE,
      })
      server.put('effect', 'eff_setup', {
        id: 'eff_setup',
        kind: 'worktree.setup',
        target: { kind: 'issue', id: ID },
        machineId: 'm1',
        input: { issueId: ID },
        cancelRequested: false,
        effect,
        result,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
        revision: 1,
      })
    }

    it('is reviewed in full, and allowing it sends the hash that was shown', async () => {
      const mounted = await mountOnEmptyDevice(<CommandStatusStrip issue={OPEN} />, {
        world: (server) =>
          setup(
            server,
            { status: 'failed', error: { code: 'needs-approval', message: 'Waiting for you.' } },
            {
              review: {
                hash: HASH,
                commands: {
                  copy: ['.env'],
                  setup: { posix: ['install\u202e now'], windows: ['install\u202e now'] },
                  setupTimeoutSeconds: 600,
                  teardownTimeoutSeconds: 120,
                },
                scripts: [],
              },
            },
          ),
      })
      fireEvent.click(await screen.findByRole('button', { name: 'Review' }))
      const dialog = await screen.findByTestId('project-commands-review')
      expect(dialog.textContent).toContain('install⟨U+202E⟩ now')
      expect(dialog.textContent).toContain('.env')
      expect(dialog.textContent).toContain('can start other code that is not listed')
      expect(mounted.commands.setUpWorktree).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Allow and run setup' }))
      expect(mounted.commands.setUpWorktree).toHaveBeenCalledWith(ID, HASH)
    })

    it('that failed is tried again, without an approval', async () => {
      const mounted = await mountOnEmptyDevice(<CommandStatusStrip issue={OPEN} />, {
        world: (server) =>
          setup(
            server,
            { status: 'failed', error: { code: 'command-failed', message: 'It failed.' } },
            { command: 'bun install', exitCode: 1, output: 'no network' },
          ),
      })
      fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
      expect(mounted.commands.setUpWorktree).toHaveBeenCalledWith(ID, undefined)
      expect(screen.getByTestId('command-status-strip').textContent).toContain('no network')
    })

    it('that worked but copied a file git does not ignore still says so', async () => {
      await mountOnEmptyDevice(<CommandStatusStrip issue={OPEN} />, {
        world: (server) =>
          setup(
            server,
            { status: 'succeeded' },
            { outcome: 'done', copies: [{ path: '.env', state: 'copied', notIgnored: true }] },
          ),
      })
      const strip = await screen.findByTestId('command-status-strip')
      expect(strip.textContent).toContain('could be committed: .env')
    })
  })
})
