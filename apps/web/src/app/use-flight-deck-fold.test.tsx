// @vitest-environment happy-dom
import { MobxPool } from '@podium/client-graph'
import { createPoolProjection } from '@podium/client-graph/runtime-pool'
import { act, cleanup, screen } from '@testing-library/react'
import { useMemo, useSyncExternalStore } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { fixtureRuntimeRender } from '@/test-support/fixture-runtime-render'
import { readDeckChoices, useFlightDeckFold } from './use-flight-deck-fold'

const state = vi.hoisted(() => ({ pool: null as unknown }))
vi.mock('./store-worklist-pool', () => ({
  useWorklistPoolProjection: (read: (pool: MobxPool) => unknown) => {
    const projection = useMemo(() => createPoolProjection(state.pool as MobxPool, read), [read])
    return useSyncExternalStore(projection.subscribe, projection.getSnapshot)
  },
}))
const stored = new Map<string, string>()
const listeners = new Set<(keys: ReadonlySet<string>) => void>()
const render = fixtureRuntimeRender({
  deviceState: {
    get: (key: string) => stored.get(key) ?? null,
    set: (key: string, value: string) => {
      stored.set(key, value)
      for (const notify of listeners) notify(new Set([key]))
    },
    subscribe: (notify: (keys: ReadonlySet<string>) => void) => {
      listeners.add(notify)
      return () => listeners.delete(notify)
    },
  },
})
afterEach(() => {
  cleanup()
  ;(state.pool as MobxPool).dispose()
})

const stamp = '2026-10-01T12:00:00Z'
const task = (id: string, parentId: string | null = null) => ({
  kind: 'issue',
  id,
  value: {
    id,
    seq: 1,
    title: id,
    parentId,
    stage: 'in_progress',
    audience: 'human',
    repoPath: '/synthetic',
    deps: [],
    createdAt: stamp,
    updatedAt: stamp,
  },
})
const agent = (id: string, issueId: string) => ({
  kind: 'session',
  id,
  value: {
    sessionId: id,
    issueId,
    cwd: '/synthetic',
    agentKind: 'codex',
    status: 'live',
    archived: false,
    createdAt: stamp,
    lastActiveAt: stamp,
    agentState: { phase: 'working', since: stamp },
  },
})

let choose: (collapsed: boolean) => void
function Column({ taskId }: { taskId: string | null }) {
  const [collapsed, setCollapsed] = useFlightDeckFold(taskId)
  choose = setCollapsed
  return <p>{collapsed ? 'folded' : 'open'}</p>
}

it('opens by itself only for a task with several agents, and keeps what you choose per task', () => {
  const pool = new MobxPool({ selectedIssueId: null, coarseNow: Date.parse(stamp) })
  state.pool = pool
  pool.apply({
    type: 'replace',
    rows: [
      task('alone'),
      agent('a1', 'alone'),
      task('team'),
      task('phase', 'team'),
      task('part', 'phase'),
      agent('t1', 'team'),
      agent('t2', 'part'),
    ] as never,
  })
  const now = () => screen.getByText(/folded|open/).textContent
  const ui = render(<Column taskId="alone" />)
  const show = (taskId: string | null) => ui.rerender(<Column taskId={taskId} />)
  expect(now()).toBe('folded')
  show('team')
  expect(now()).toBe('open')
  show('alone')
  expect(now()).toBe('folded')

  // A second agent joins while you read: the column stays as it is until the next opening.
  act(() => pool.apply({ type: 'update', rows: [agent('a2', 'alone')] as never }))
  expect(now()).toBe('folded')
  show('team')
  act(() => choose(true))
  expect(now()).toBe('folded')
  show('alone')
  expect(now()).toBe('open')
  show('team')
  expect(now()).toBe('folded')
})

it('reads a damaged or empty stored choice as no choice', () => {
  for (const raw of [null, '', '{', '{"a":true}', '[["a"],[1,true],null]'])
    expect(readDeckChoices(raw)).toEqual([])
  expect(readDeckChoices('[["a",true]]')).toEqual([['a', true]])
})
