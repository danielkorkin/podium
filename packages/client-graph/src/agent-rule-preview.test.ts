import { AgentRules, asIssueId } from '@podium/model'
import { beforeAll, expect, it } from 'vitest'
import { agentRulePreview, promptRulePreview } from './agent-rule-preview'
import { fullDevice } from './full-device-fixture'
import { loadSyncedModels } from './models'
import { MobxPool } from './pool'

beforeAll(() => loadSyncedModels())

const at = '2026-12-28T12:00:00Z'
const task = (id: string, over: object = {}) => ({
  kind: 'issue',
  id,
  value: {
    id,
    seq: 1,
    title: 'Fix the docs',
    type: 'task',
    stage: 'backlog',
    labels: [],
    deps: [],
    repoPath: '/r',
    defaultAgent: 'auto',
    defaultModel: 'auto',
    defaultEffort: 'auto',
    createdAt: at,
    updatedAt: at,
    ...over,
  },
})

function poolWith(rules: object, ...tasks: ReturnType<typeof task>[]) {
  const pool = fullDevice(new MobxPool({ selectedIssueId: null, coarseNow: Date.parse(at) }))
  pool.apply({
    type: 'replace',
    rows: [
      {
        kind: 'userPreferences',
        id: 'me',
        value: { id: 'me', agentRules: AgentRules.parse(rules) },
      },
      { kind: 'agentProfile', id: 'p', value: { id: 'p', name: 'Cheap', createdAt: at } },
      ...tasks,
    ],
  } as never)
  return pool
}

const preview = (rules: object, ...tasks: ReturnType<typeof task>[]) =>
  agentRulePreview(poolWith(rules, ...tasks), asIssueId(tasks[0]!.id))

const fixed = { fixed: [{ id: 'f', profileId: 'p', titleWords: ['docs'] }] }

it('names the fixed rule that will choose, or announces the written ones', () => {
  expect(preview(fixed, task('t'))).toEqual({
    by: 'rule',
    rule: 'title has “docs”',
    profile: 'Cheap',
  })
  const described = [{ id: 'd', profileId: 'p', text: 'small things' }]
  expect(preview({ ...fixed, described }, task('t', { title: 'Other' }))).toEqual({ by: 'written' })
  expect(preview(fixed, task('t', { title: 'Other' }))).toBeUndefined()
  expect(preview({}, task('t'))).toBeUndefined()
})

it('says nothing when the task names an agent or gets a profile from above', () => {
  expect(preview(fixed, task('t', { defaultAgent: 'codex' }))).toBeUndefined()
  expect(preview(fixed, task('t', { agentProfileId: 'x' }))).toBeUndefined()
  const grand = task('g', { agentProfileId: 'x' })
  expect(
    preview(fixed, task('t', { parentId: 'm' }), task('m', { parentId: 'g' }), grand),
  ).toBeUndefined()
  const deps = [{ id: 'm', type: 'discovered-from' }]
  expect(preview(fixed, task('t', { deps }), task('m', { parentId: 'g' }), grand)).toBeUndefined()
  // The task it was discovered from does not count, only the root above it.
  expect(
    preview(
      fixed,
      task('t', { deps }),
      task('m', { parentId: 'g', agentProfileId: 'x' }),
      task('g'),
    ),
  ).toMatchObject({ by: 'rule' })
})

it('reads a new task’s prompt by its first line, and says nothing before one is written', () => {
  const pool = poolWith(fixed)
  expect(promptRulePreview(pool, '\n Fix the docs\nplease', undefined)).toMatchObject({
    by: 'rule',
    profile: 'Cheap',
  })
  expect(promptRulePreview(pool, 'Fix the build\nnot the docs', undefined)).toBeUndefined()
  const described = [{ id: 'd', profileId: 'p', text: 'small things' }]
  expect(promptRulePreview(poolWith({ described }), '  ', undefined)).toBeUndefined()
  expect(promptRulePreview(poolWith({ described }), 'x', undefined)).toEqual({ by: 'written' })
  const mine = poolWith({ fixed: [{ id: 'f', profileId: 'p', repoIds: ['repo_1'] }] })
  expect(promptRulePreview(mine, 'x', 'repo_1')).toMatchObject({ by: 'rule' })
  expect(promptRulePreview(mine, 'x', 'repo_2')).toBeUndefined()
})
