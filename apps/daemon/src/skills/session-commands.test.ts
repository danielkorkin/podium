import { AGENT_MANIFESTS, supported } from '@podium/harness'
import { MACHINE_QUERY_KINDS, SESSION_COMMANDS_MAX } from '@podium/protocol'
import { describe, expect, it } from 'vitest'
import type { FoundSkill } from './list'
import { commandsAnswer, type TypedSources, typedCommands } from './session-commands'

const found = (name: string, more: Partial<FoundSkill> = {}): FoundSkill => ({
  name,
  description: `About ${name}`,
  scope: 'global',
  source: 'folder',
  path: `/s/${name}/SKILL.md`,
  agents: ['claude-code'],
  ...more,
})
const rows = (more: Partial<TypedSources>) =>
  typedCommands({
    harness: 'claude-code',
    skills: AGENT_MANIFESTS['claude-code'].skills,
    family: 'server',
    found: [],
    commands: [],
    below: '',
    ...more,
  })
const names = (more: Partial<TypedSources>) => rows(more).map((row) => row.name)

describe('typedCommands', () => {
  it('says what to type, what may follow it and where it comes from', () => {
    expect(
      rows({
        found: [found('kit:ship', { source: 'plugin', plugin: 'kit', argumentHint: '[target]' })],
        commands: [{ name: 'compact', description: 'Free up context' }],
      }),
    ).toEqual([
      {
        name: 'compact',
        kind: 'command',
        description: 'Free up context',
        text: '/compact',
        scope: 'global',
        source: 'builtin',
      },
      {
        name: 'kit:ship',
        kind: 'skill',
        description: 'About kit:ship',
        text: '/kit:ship',
        scope: 'global',
        source: 'plugin',
        plugin: 'kit',
        argumentHint: '[target]',
      },
    ])
  })

  it('leaves out what is switched off, in Podium or in the agent’s own config', () => {
    const skills = [found('a'), found('b'), found('c', { offIn: ['claude-code'] })]
    expect(names({ found: skills, off: ['a'] })).toEqual(['b'])
    // A built-in skill is a command of the program too, and stays off there.
    const commands = [{ name: 'review', description: '' }]
    const review = found('review', { source: 'builtin', path: '' })
    expect(names({ found: [review], commands, off: ['review'] })).toEqual([])
    expect(names({ commands, off: ['review'] })).toEqual([])
    expect(names({ found: [review], commands })).toEqual(['review'])
  })

  it('keeps to the project’s profile, which leaves the project’s and built-in skills alone', () => {
    const skills = [
      found('kept'),
      found('other'),
      found('ours', { scope: 'project' }),
      found('init', { source: 'builtin' }),
    ]
    expect(names({ found: skills, only: ['kept'] })).toEqual(['init', 'kept', 'ours'])
    // Grok cannot leave out a skill at a start, so all of them work.
    const { grok } = AGENT_MANIFESTS
    expect(names({ found: skills, only: ['kept'], skills: grok.skills })).toContain('other')
  })

  it('passes over skills for the agent only and those of folders the session is not in', () => {
    const skills = [
      found('hidden', { agentOnly: true }),
      found('web', { scope: 'project', within: 'apps/web' }),
    ]
    expect(names({ found: skills })).toEqual([])
    expect(names({ found: skills, below: 'apps/website' })).toEqual([])
    expect(names({ found: skills, below: 'apps/web' })).toEqual(['web'])
    expect(names({ found: skills, below: 'apps/web/src' })).toEqual(['web'])
  })

  it('shows the project’s skill where a personal one has the same name', () => {
    const skills = [found('pdf'), found('pdf', { scope: 'project', description: 'Ours' })]
    expect(rows({ found: skills })).toEqual([
      expect.objectContaining({ name: 'pdf', scope: 'project', description: 'Ours' }),
    ])
  })

  it('leaves out the commands that may open a screen, in a terminal session only', () => {
    const commands = [
      { name: 'compact', description: '' },
      { name: 'model', description: '' },
    ]
    expect(names({ commands, family: 'terminal' })).toEqual(['compact'])
    expect(names({ commands, family: 'server' })).toEqual(['compact', 'model'])
  })

  it('types a skill in the agent’s own way', () => {
    const typed = { skill: (name: string) => `$${name}`, commands: () => [] }
    const skills = { typed, perLaunchSwitch: supported(true as const) }
    expect(rows({ harness: 'codex', skills, found: [found('pdf')] })[0]?.text).toBe('$pdf')
  })

  it('answers no more rows than the answer holds, and says so', () => {
    const many = (count: number) =>
      rows({ found: Array.from({ length: count }, (_, at) => found(`s${at}`)) })
    const { answer } = MACHINE_QUERY_KINDS.sessionCommands
    const cut = commandsAnswer(many(SESSION_COMMANDS_MAX + 1), false)
    expect(answer.parse(cut)).toMatchObject({ truncated: true })
    expect(cut.commands).toHaveLength(SESSION_COMMANDS_MAX)
    expect(commandsAnswer(many(SESSION_COMMANDS_MAX), false)).not.toHaveProperty('truncated')
    expect(commandsAnswer(many(1), true)).toHaveProperty('truncated', true)
  })
})
