/** The Saved prompts harness's data: two people, one project, and a save another person beat. */
import { fullDevice } from '@podium/client-graph/full-device-fixture'
import { headerEntities } from '@podium/client-graph/header-entities'
import { MobxPool } from '@podium/client-graph/pool'
import { rosterFacts } from '@podium/client-graph/worklist/view-model'
import { asRepoId, savedPromptId } from '@podium/model/browser'

const empty = new URLSearchParams(location.search).has('empty')
const site = asRepoId('repo-site')
const pool = fullDevice(new MobxPool({ selectedIssueId: null, coarseNow: 0 }))
const prompt = (own: number, name: string, text: string, more?: object) => {
  const id = savedPromptId(more ? null : 'mem_ana', `spr_00000000-0000-4000-8000-00000000000${own}`)
  const at = '2026-01-01T00:00:00Z'
  const by = { createdBy: 'mem_ana', updatedBy: 'mem_ana', createdAt: at, updatedAt: at }
  const value = { id, repoId: more ? site : null, name, text, revision: 1, ...by, ...more }
  return { kind: 'savedPrompt', id, value }
}
const member = (id: string, name: string) => ({
  kind: 'member',
  id,
  value: { id, displayName: name },
})
const notes = prompt(3, 'Release notes', 'Write the release notes for {{version}}.', {})
const update = (rows: object[]) => pool.apply({ type: 'update', rows } as never)
update([
  member('mem_ana', 'Ana'),
  member('mem_bo', 'Bo'),
  { kind: 'repo', id: site, value: { id: site, name: 'website', path: '/src/website' } },
  ...(empty
    ? []
    : [
        prompt(1, 'Review a change', 'Review {{branch}} for bugs. Look hardest at {{area}}.'),
        prompt(2, 'Explain it simply', 'Explain this to somebody new to the project.'),
        notes,
        prompt(4, 'Check the copy', 'Read every sentence a customer sees.', {
          updatedBy: 'mem_bo',
        }),
      ]),
])
rosterFacts(pool).accept(['mem_ana', 'mem_bo'], 'mem_ana')
const scan = { kind: 'repository', machineId: 'laptop', repoId: site, path: '/src/website' }
headerEntities(pool).apply([
  { kind: 'repository', id: 'scan0', value: { ...scan, worktrees: [] } },
] as never)
headerEntities(pool).order('repository', ['scan0'])
export const useWorklistPool = (): MobxPool => pool

const trpc = {
  sync: {
    submit: {
      // Somebody else saved a moment earlier.
      async mutate() {
        const text = 'Write the release notes for {{version}}, newest change first.'
        const value = { ...notes.value, text, revision: 2, updatedBy: 'mem_bo' }
        update([{ ...notes, value }])
        return { outcome: 'rejected', refusal: { kind: 'conflict' } }
      },
    },
  },
}
export const useSettingsTrpc = () => trpc as never
export const useSettingsClient = () => ({ trpc, owner: { principal: { userId: 'mem_ana' } } })
