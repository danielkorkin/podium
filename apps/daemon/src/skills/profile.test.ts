import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { AGENT_MANIFESTS } from '@podium/harness'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { settleSkills } from './profile'

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'podium-profile-'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const put = (path: string, text = ''): void => {
  mkdirSync(dirname(join(home, path)), { recursive: true })
  writeFileSync(join(home, path), text)
}
const settle = (agentKind: 'codex' | 'grok' | 'shell', posture: object) =>
  settleSkills(
    { mode: 'autonomous', ...posture },
    { agentKind, cwd: join(home, 'app/packages/ui') },
    async (kind) => ({
      account: { home, roots: AGENT_MANIFESTS[kind as 'codex'].roots(home, { HOME: home }) },
    }),
    new AbortController().signal,
  )

it('leaves out what is installed and not in the profile, but not the project’s or built-in skills', async () => {
  put('app/.git', 'gitdir: elsewhere')
  put('app/.agents/skills/ours/SKILL.md')
  // The project has its own copy, so the name stays on.
  put('app/.agents/skills/both/SKILL.md')
  for (const name of ['both', 'design', 'pdf', 'notes', '.system/imagegen'])
    put(`.codex/skills/${name}/SKILL.md`)
  expect(
    await settle('codex', { skillsOnly: ['design', 'elsewhere'], skillsOff: ['ours'] }),
  ).toEqual({
    mode: 'autonomous',
    skillsOff: ['notes', 'ours', 'pdf'],
  })
})

it('changes nothing without a profile, or for a program that cannot leave a skill out', async () => {
  put('.grok/skills/pdf/SKILL.md')
  put('.codex/skills/pdf/SKILL.md')
  expect(await settle('codex', { skillsOff: ['x'] })).toEqual({
    mode: 'autonomous',
    skillsOff: ['x'],
  })
  for (const kind of ['grok', 'shell'] as const)
    expect(await settle(kind, { skillsOnly: [] })).toEqual({ mode: 'autonomous' })
})
