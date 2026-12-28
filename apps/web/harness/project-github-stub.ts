/** The sheet's client seams for its harness: the shipping commands over invented answers. */
export * from '../../../packages/client-core/src/react/index'

import { createCommands } from '@podium/client-core/commands'
import { MobxPool } from '@podium/client-graph'
import { fullDevice } from '@podium/client-graph/full-device-fixture'
import { SHELL_SUMMARIES } from '@podium/client-graph/shell-schema'
import { asMachineId, asUserId, checkoutRepositoryId } from '@podium/model'
import { makeIssue } from '@/lib/test-issue'
import {
  BRANCHES,
  CHECK_LOG,
  DIFF,
  ISSUES,
  issueDetail,
  MERGED,
  PULL,
  PULLS,
  REPO,
  THREADS,
} from './project-github-data'

const query = new URLSearchParams(location.search)
const gate = query.get('gate')

const pool = fullDevice(
  new MobxPool({ selectedIssueId: null, coarseNow: Date.now() }, undefined, {
    summaries: SHELL_SUMMARIES,
    issueIdByRef: () => undefined,
  }),
)
const PATH = '/work/weather-station'
const task = (id: string, seq: number, over: Record<string, unknown>) => ({
  ...makeIssue({
    id,
    seq,
    prefix: 'WS',
    displayRef: `WS-${seq}`,
    repoPath: PATH,
    worktreePath: `${PATH}/.worktrees/issue-${seq}`,
    branch: null as never,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  }),
  ...over,
})
pool.apply({
  type: 'replace',
  rows: [
    {
      kind: 'worktree',
      id: PATH,
      value: {
        path: PATH,
        repoId: 'ws',
        prefix: 'WS',
        repoPath: PATH,
        repoName: 'weather-station',
      } as never,
    },
    {
      kind: 'repository',
      id: checkoutRepositoryId({ machineId: 'studio', path: PATH }),
      value: {
        path: PATH,
        repoId: 'ws',
        kind: 'repository',
        machineId: 'studio',
        name: 'weather-station',
        originUrl: 'git@github.com:acme/weather-station.git',
        worktrees: [],
      } as never,
    },
    { kind: 'machine', id: 'studio', value: { id: 'studio', name: 'studio' } as never },
    ...[
      task('t41', 41, {
        title: 'Keep the last reading',
        branch: 'issue/41-keep-last-reading',
        githubIssueUrl: `${REPO}/issues/97`,
      }),
      task('t44', 44, { title: 'Calm hours', stage: 'review', prUrl: `${REPO}/pull/127` }),
    ].map((value) => ({ kind: 'issue' as const, id: value.id, value: value as never })),
  ],
})
export const useWorklistPool = (): MobxPool | null => pool
export const useWorklistPoolProjection = <T>(read: (pool: MobxPool) => T): T => read(pool)

const ready = { state: 'ready' }
const answers: Record<string, (request: Record<string, unknown>) => unknown> = {
  'github.pulls': ({ state }) => ({
    pulls: state === 'open' ? PULLS : state === 'merged' ? MERGED : [],
    more: false,
  }),
  'github.pull': ({ number }) => ({
    pull:
      number === 128
        ? PULL
        : ((row) =>
            row && {
              ...PULL,
              ...row,
              body: '',
              mergeable: 'yes',
              checkRuns: PULL.checkRuns.slice(-10),
              comments: [],
            })(PULLS.find((each) => each.number === number)) || null,
  }),
  'github.pull-diff': () => ({ diff: DIFF }),
  'github.pull-threads': () => ({ threads: THREADS, more: false }),
  'github.check-log': () => ({ log: CHECK_LOG }),
  'github.issues': ({ state }) => ({ issues: state === 'open' ? ISSUES : [], more: false }),
  'github.issue': ({ number }) => ({ issue: issueDetail(number as number) }),
}
const empty: Record<string, unknown> = {
  'github.pulls': { pulls: [], more: false },
  'github.pull': { pull: null },
  'github.pull-diff': { diff: '' },
  'github.issues': { issues: [], more: false },
  'github.issue': { issue: null },
}
const asks: unknown[] = []
Object.assign(window, { projectGitHubAsks: asks })
const api = {
  sync: {
    submit: {
      mutate: async () => ({
        outcome: 'applied',
        result: { disposition: 'queued' },
        receipt: { feedId: 'feed', epoch: 'epoch', seq: 1 },
        replayed: false,
      }),
    },
  },
  machineQueries: {
    ask: {
      query: async (request: { kind: string; request: Record<string, unknown> }) => {
        asks.push(request)
        if (gate === 'waiting') return await new Promise(() => {})
        if (gate === 'offline')
          return { ok: false, reason: 'machine-offline', message: 'The machine is offline.' }
        if (request.kind === 'git.branches')
          return { ok: true, answer: { branches: BRANCHES, more: false } }
        if (gate)
          return {
            ok: true,
            answer: {
              github:
                gate === 'failed'
                  ? { state: 'failed', message: 'GitHub did not answer in time.' }
                  : { state: gate },
              ...(empty[request.kind] as object),
            },
          }
        return {
          ok: true,
          answer: { github: ready, ...(answers[request.kind]?.(request.request) as object) },
        }
      },
    },
  },
}
const commands = createCommands({
  api,
  fileMachine: () => asMachineId('studio'),
  machineName: () => 'studio',
  userId: asUserId('person'),
  ui: {},
  outbox: {},
  notices: { error: () => {} },
} as never)
export const useCommands = () => commands
export const useRequestClient = () => api
const ui = { setOpenIssueId: () => {}, setView: () => {} }
export const useUi = () => ui
const store = new Map<string, string>()
const device = {
  get: (key: string) => store.get(key) ?? null,
  set: (key: string, value: string) => void store.set(key, value),
  subscribe: () => () => {},
}
export const useDeviceState = () => device
export const useCheckoutSignal = () => undefined
