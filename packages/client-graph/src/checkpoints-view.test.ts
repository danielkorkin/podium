import type { CheckpointDiffAnswer, CheckpointListAnswer } from '@podium/protocol'
import { observable, runInAction } from 'mobx'
import { describe, expect, it, vi } from 'vitest'
import { CheckpointsView, checkpointLabel, discardOf } from './checkpoints-view'
import { parseStatus, type StatusEntry } from './git-panel'

const ID = '1790000000000-0a1b2c3d'
const UNDO = '1790000001000-0a1b2c3d'
const checkpoint = { id: ID, at: '2026-12-27T10:00:00.000Z', reason: 'turn-end' as const }

function fixture(
  use: Partial<CheckpointListAnswer> = {},
  diff: Partial<CheckpointDiffAnswer> = {},
) {
  const records = observable.map<string, { inFlight: boolean; status: string; result?: unknown }>()
  const list: CheckpointListAnswer = {
    checkpoints: [checkpoint],
    working: false,
    merging: false,
    ...use,
  }
  const ports = {
    refreshSignal: () => () => {},
    checkpoints: vi.fn(async () => list),
    checkpointDiff: vi.fn(async () => ({
      files: [
        { path: 'later.ts', status: 'D' as const },
        { path: 'a.ts', status: 'M' as const },
      ],
      total: 2,
      ...diff,
    })),
    restore: vi.fn(async (_input: unknown) => {}),
    effect: (id: string) => records.get(id) as never,
    mintId: () => 'eff_1',
    changed: vi.fn(),
  }
  const view = new CheckpointsView('/w', undefined, ports)
  const ready = () => vi.waitFor(() => expect(view.asked.loading).toBe(false))
  return { view, ports, records, ready, list }
}
const entry = (more: Partial<StatusEntry> = {}): StatusEntry => ({
  x: ' ',
  y: 'M',
  path: 'a.ts',
  untracked: false,
  ...more,
})

describe('the dialog', () => {
  it('asks nothing of the machine before it has shown which files would be deleted', async () => {
    const f = fixture()
    f.view.ask({ checkpoint })
    expect(f.view.canConfirm).toBe(false)
    await f.view.confirm()
    expect(f.ports.restore).not.toHaveBeenCalled()
    await f.ready()
    expect(f.view.deletes).toEqual(['later.ts'])
    expect(f.view.canConfirm).toBe(true)
    void f.view.confirm()
    await vi.waitFor(() =>
      expect(f.ports.restore).toHaveBeenCalledWith({ root: '/w', id: 'eff_1', checkpoint: ID }),
    )
    f.view.close()
  })

  it.each([
    ['main checkout', { shared: 'main-checkout' as const }],
    ['other sessions', { shared: 'other-sessions' as const }],
    ['agent mid-turn', { working: true }],
    ['merge', { merging: true }],
  ])('does not restore every file: %s', async (_name, use) => {
    const f = fixture(use)
    f.view.ask({ checkpoint })
    await f.ready()
    expect(f.view.blocked).toBeTruthy()
    await f.view.confirm()
    expect(f.ports.restore).not.toHaveBeenCalled()
  })

  it('warns of an agent mid-turn before one file goes back, and says so to the machine', async () => {
    const f = fixture({ working: true, shared: 'main-checkout' })
    f.view.ask({ checkpoint, paths: ['a.ts'] })
    await f.ready()
    expect(f.view.warnsWorking).toBe(true)
    expect(f.view.deletes).toEqual([])
    void f.view.confirm()
    expect(f.ports.restore).toHaveBeenCalledWith(
      expect.objectContaining({ paths: ['a.ts'], whileWorking: true }),
    )
    f.view.close()
  })

  it('does not go ahead when the machine could not be read, or the checkpoint has gone', async () => {
    const offline = fixture()
    offline.ports.checkpoints.mockRejectedValue(new Error('laptop is offline.'))
    offline.view.ask({ checkpoint })
    await offline.ready()
    expect(offline.view.blocked).toBe('laptop is offline.')
    expect(offline.view.canConfirm).toBe(false)
    const gone = fixture({}, { gone: true, files: [], total: 0 })
    gone.view.ask({ checkpoint })
    await gone.ready()
    expect(gone.view.blocked).toContain('no longer kept')
  })

  it('discards both names of a renamed file, and names a new file as deleted', async () => {
    const f = fixture()
    f.view.ask(discardOf(entry({ x: 'R', path: 'new.ts', renamedFrom: 'old.ts' })))
    await f.ready()
    expect(f.view.asking?.paths).toEqual(['old.ts', 'new.ts'])
    expect(f.view.deletes).toEqual(['new.ts'])
    f.view.ask(discardOf(entry({ x: '?', y: '?', untracked: true, path: 'dir/' })))
    await f.ready()
    expect(f.view.deletes).toEqual(['dir/'])
    f.view.ask(discardOf(entry()))
    await f.ready()
    expect(f.view.deletes).toEqual([])
    expect(f.ports.checkpointDiff).not.toHaveBeenCalled()
  })

  it('says when more files would be deleted than the machine named', async () => {
    const f = fixture({}, { files: [{ path: 'later.ts', status: 'D' }], total: 900 })
    f.view.ask({ checkpoint })
    await f.ready()
    expect(f.view.deletesMore).toBe(true)
  })

  it('leaves a discard alone during a merge', async () => {
    const f = fixture({ merging: true })
    f.view.ask(discardOf(entry()))
    await f.ready()
    expect(f.view.blocked).toContain('merge')
  })
})

describe('after a restore', () => {
  it('re-reads the files once it ended, and offers to undo the same files', async () => {
    const f = fixture()
    f.view.ask(discardOf(entry()))
    await f.ready()
    const done = f.view.confirm()
    expect(f.view.busy).toBe(true)
    runInAction(() => f.records.set('eff_1', { inFlight: true, status: 'pending' }))
    expect(f.ports.changed).not.toHaveBeenCalled()
    runInAction(() =>
      f.records.set('eff_1', {
        inFlight: false,
        status: 'succeeded',
        result: { total: 1, undo: UNDO },
      }),
    )
    await done
    expect(f.ports.changed).toHaveBeenCalledOnce()
    expect(f.view.busy).toBe(false)
    expect(f.view.undo).toMatchObject({ checkpoint: { id: UNDO }, paths: ['a.ts'], undo: true })
  })

  it('names each file it left alone, and counts those the machine did not name', async () => {
    const f = fixture()
    f.view.ask({ checkpoint })
    await f.ready()
    const done = f.view.confirm()
    runInAction(() =>
      f.records.set('eff_1', {
        inFlight: false,
        status: 'succeeded',
        result: {
          total: 1,
          undo: UNDO,
          kept: [{ path: 'big.sqlite', reason: 'not-saved' }],
          keptTotal: 3,
        },
      }),
    )
    await done
    expect(f.view.keptLines[0]).toMatch(/^big\.sqlite: left alone/)
    expect(f.view.keptLines[1]).toBe('and 2 more')
  })

  it('offers no undo when nothing changed, and shows a refusal of the server', async () => {
    const f = fixture()
    f.view.ask(discardOf(entry()))
    await f.ready()
    const done = f.view.confirm()
    runInAction(() =>
      f.records.set('eff_1', {
        inFlight: false,
        status: 'succeeded',
        result: { total: 0, undo: UNDO },
      }),
    )
    await done
    expect(f.view.undo).toBeUndefined()
    f.ports.restore.mockRejectedValueOnce(new Error('No access.'))
    f.view.ask(discardOf(entry()))
    await f.ready()
    await f.view.confirm()
    expect(f.view.refusal).toBe('No access.')
    expect(f.view.busy).toBe(false)
  })
})

describe('words and names', () => {
  it('never calls an approximate start exact', () => {
    expect(checkpointLabel({ ...checkpoint, reason: 'turn-start' })).toBe('Before a turn')
    expect(checkpointLabel({ ...checkpoint, reason: 'turn-start', approximate: true })).toBe(
      'Just after a turn began',
    )
  })

  it('reads a name git quoted as the name on disk', () => {
    const { entries } = parseStatus(
      '## main\n M "caf\\303\\251 \\360\\237\\230\\200.txt"\n M "a\\"b\\\\303.txt"\n',
    )
    expect(entries.map((e) => e.path).sort()).toEqual(['a"b\\303.txt', 'café 😀.txt'])
  })
})
