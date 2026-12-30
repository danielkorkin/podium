import { asIssueId, asMachineId, asSessionId } from '@podium/model'
import { describe, expect, it, vi } from 'vitest'
import type { PodiumClientApi } from '../api'
import { MachineQueryError } from '../machine-queries'
import type { CommandDeps } from './context'
import { createFilesCommands } from './files'

function fixture() {
  const read = vi.fn(async () => ({ content: 'read' }))
  const write = vi.fn(async () => ({ hash: 'written' }))
  const ask = vi.fn(async (input: { kind: string }) => ({
    ok: true,
    answer:
      input.kind === 'git.read'
        ? { ok: true, output: 'git' }
        : input.kind === 'file.read'
          ? { ok: true, path: '/repo/a', content: 'read' }
          : { ok: true, path: '/repo', entries: [] },
  }))
  const api = {
    files: { read: { query: read }, write: { mutate: write } },
    machineQueries: { ask: { query: ask } },
  } as unknown as PodiumClientApi
  return {
    commands: createFilesCommands(
      {
        api,
        fileMachine: () => asMachineId('m-file'),
        machineName: () => 'laptop',
      } as unknown as CommandDeps<PodiumClientApi>,
      () => {},
    ),
    read,
    write,
    ask,
  }
}

describe('file commands ask the scoped machine', () => {
  it('reads session, checkout and immutable artifact scopes without changing the payload', async () => {
    const f = fixture()
    const sessionId = asSessionId('s-file')
    const machineId = asMachineId('m-file')
    const issueId = asIssueId('i-file')
    await f.commands.read({ kind: 'session', sessionId }, 'a.txt')
    await f.commands.read({ kind: 'worktree', machineId, root: '/repo' }, 'b.txt')
    await f.commands.read({ kind: 'artifact', issueId, artifactId: 'artifact' as never }, 'c.txt')
    expect(f.ask.mock.calls).toEqual([
      [{ machineId, kind: 'file.read', request: { sessionId, path: 'a.txt' } }, undefined],
      [{ machineId, kind: 'file.read', request: { root: '/repo', path: 'b.txt' } }, undefined],
    ])
    expect(f.read).toHaveBeenCalledExactlyOnceWith({
      issueId,
      artifactId: 'artifact',
      path: 'c.txt',
    })
  })

  it('keeps the write base hash and rejects an artifact write before making a request', async () => {
    const f = fixture()
    const sessionId = asSessionId('s-file')
    await f.commands.write({
      scope: { kind: 'session', sessionId },
      path: 'a.txt',
      content: 'new',
      baseHash: 'old',
    })
    expect(f.write).toHaveBeenCalledExactlyOnceWith({
      sessionId,
      path: 'a.txt',
      content: 'new',
      baseHash: 'old',
    })
    await expect(
      f.commands.write({
        scope: { kind: 'artifact', issueId: asIssueId('i-file'), artifactId: 'a' as never },
        path: 'a.txt',
        content: 'new',
      }),
    ).rejects.toThrow('artifact snapshots are read-only')
    expect(f.write).toHaveBeenCalledTimes(1)
  })

  it('keeps directory, status, log, working diff and existing commit inspection as queries', async () => {
    const f = fixture()
    const scope = { machineId: asMachineId('m-file'), root: '/repo' }
    await f.commands.list({ ...scope, path: 'src' })
    await f.commands.status(scope)
    await f.commands.log(scope)
    await f.commands.diff({ ...scope, path: 'a.txt' })
    await f.commands.commitFiles({ ...scope, sha: 'abc' })
    await f.commands.commitDiffFile({ ...scope, sha: 'abc', path: 'a.txt' })
    expect(f.ask.mock.calls.map((call) => call[0])).toEqual([
      { machineId: scope.machineId, kind: 'file.list', request: { root: scope.root, path: 'src' } },
      ...[
        { op: 'statusProbe' },
        { op: 'logPanel' },
        { op: 'diffFile', args: { path: 'a.txt' } },
        { op: 'commitFiles', args: { sha: 'abc' } },
        { op: 'commitDiffFile', args: { sha: 'abc', path: 'a.txt' } },
      ].map((request) => ({
        machineId: scope.machineId,
        kind: 'git.read',
        request: { ...request, cwd: scope.root },
      })),
    ])
  })

  it('asks for a whole task as reads of the checkout, naming only a commit after the first', async () => {
    const f = fixture()
    const at = { machineId: asMachineId('m-file'), root: '/repo' }
    const sha = 'abcdef1234'
    await f.commands.commitOf({ ...at, ref: 'main' })
    await f.commands.mergeBase({ ...at, sha })
    await f.commands.countCommits({ ...at, from: sha, to: 'fedcba4321' })
    await f.commands.sinceFiles({ ...at, sha })
    await f.commands.sinceLog({ ...at, sha })
    await f.commands.sinceDiffFile({ ...at, sha, path: 'b.ts', from: 'a.ts' })
    const calls = f.ask.mock.calls as unknown as [{ request: { op: string; args: unknown } }][]
    expect(calls.map(([call]) => [call.request.op, call.request.args])).toEqual([
      ['revParseVerify', { ref: 'main' }],
      ['mergeBase', { sha }],
      ['revListCount', { from: sha, to: 'fedcba4321' }],
      ['sinceFiles', { sha }],
      ['sinceLog', { sha }],
      ['sinceDiffFile', { sha, path: 'b.ts', from: 'a.ts' }],
    ])
  })

  it('shows machine-offline at once and permits an explicit retry', async () => {
    const f = fixture()
    f.ask.mockResolvedValueOnce({
      ok: false,
      reason: 'machine-offline',
      message: 'offline',
    } as never)
    const scope = { kind: 'worktree', root: '/repo', machineId: asMachineId('m-file') } as const
    const started = performance.now()
    await expect(f.commands.read(scope, 'a.txt')).rejects.toMatchObject({
      reason: 'machine-offline',
      message: 'laptop is offline. Start Podium on it and try again.',
    })
    expect(performance.now() - started).toBeLessThan(200)
    expect(f.ask).toHaveBeenCalledTimes(1)
    await expect(f.commands.read(scope, 'a.txt')).resolves.toMatchObject({ content: 'read' })
    expect(f.ask).toHaveBeenCalledTimes(2)
  })

  it('shows the file limit for result-too-large and reconnects after a broken request', async () => {
    const f = fixture()
    const scope = { kind: 'session', sessionId: asSessionId('s-file') } as const
    f.ask.mockResolvedValueOnce({
      ok: false,
      reason: 'result-too-large',
      message: 'large',
    } as never)
    await expect(f.commands.read(scope, 'a.txt')).rejects.toMatchObject({
      reason: 'result-too-large',
      message: 'File is too large to show (max 2 MiB).',
    })
    f.ask.mockRejectedValueOnce(new TypeError('fetch failed'))
    await expect(f.commands.read(scope, 'a.txt')).rejects.toBeInstanceOf(MachineQueryError)
    f.ask.mockResolvedValueOnce({ ok: false, reason: 'link-lost', message: 'lost' } as never)
    await expect(f.commands.read(scope, 'a.txt')).rejects.toMatchObject({
      reason: 'link-lost',
      message: 'The connection to laptop dropped. Try again.',
    })
    await expect(f.commands.read(scope, 'a.txt')).resolves.toMatchObject({ content: 'read' })
  })

  it('sends the known checkout machine for saves from either client', async () => {
    const f = fixture()
    const machineId = asMachineId('checkout-machine')
    await f.commands.write({
      scope: { kind: 'worktree', machineId, root: '/repo' },
      path: 'notes.md',
      content: 'saved',
      baseHash: 'before',
    })
    expect(f.write).toHaveBeenCalledExactlyOnceWith({
      machineId,
      root: '/repo',
      path: 'notes.md',
      content: 'saved',
      baseHash: 'before',
    })
  })
})

describe('checkpoints', () => {
  const ID = '1790000000000-0a1b2c3d'

  it('asks the scoped machine, and restores through one effect record on it', async () => {
    const machineId = asMachineId('m-file')
    const ask = vi.fn(async (input: { kind: string }) => ({
      ok: true,
      answer:
        input.kind === 'checkpoint.list'
          ? { checkpoints: [], working: false, merging: false }
          : { files: [], total: 0 },
    }))
    const mutate = vi.fn(async (_input: unknown) => ({
      outcome: 'applied',
      receipt: { feedId: 'f', epoch: 'e', seq: 1 },
      replayed: false,
    }))
    const commands = createFilesCommands(
      {
        api: { machineQueries: { ask: { query: ask } }, sync: { submit: { mutate } } },
        fileMachine: () => machineId,
      } as unknown as CommandDeps<PodiumClientApi>,
      () => {},
    )
    await commands.checkpoints({ root: '/repo' })
    await commands.checkpointDiff({ root: '/repo', checkpoint: ID, path: 'a' })
    expect(ask.mock.calls.map(([input]) => input)).toEqual([
      { machineId, kind: 'checkpoint.list', request: { cwd: '/repo' } },
      {
        machineId,
        kind: 'checkpoint.diff',
        request: { cwd: '/repo', checkpoint: ID, path: 'a' },
      },
    ])
    await commands.restore({ id: 'eff_1', root: '/repo', paths: ['a'] })
    expect(mutate.mock.calls[0]?.[0]).toMatchObject({
      command: 'effects.create',
      input: {
        id: 'eff_1',
        kind: 'checkpoint.restore',
        target: { kind: 'machine', id: machineId },
        input: { root: '/repo', paths: ['a'] },
      },
    })
  })
})
