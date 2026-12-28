import { describe, expect, it } from 'vitest'
import { asRepoId } from '../ids/brands'
import {
  projectSkills,
  SkillName,
  SkillPreferences,
  type SkillRule,
  skillRuleFor,
  skillsForStart,
  withDefaultProfile,
  withoutProfile,
  withProjectSkills,
  withSkillRule,
} from './skills'

const [site, app, later] = ['site', 'app', 'later'].map(asRepoId) as [
  ReturnType<typeof asRepoId>,
  ReturnType<typeof asRepoId>,
  ReturnType<typeof asRepoId>,
]
const web = { id: 'web', name: 'Web', skills: ['design', 'deploy'] }
const prefs = (more: Partial<SkillPreferences> = {}): SkillPreferences => ({
  ...SkillPreferences.parse({}),
  ...more,
})
const claude = 'claude-code' as const

describe('a project’s skills', () => {
  it('leaves everything on when nothing is set', () => {
    expect(skillsForStart(prefs(), { harness: claude, repoId: site })).toEqual({ off: [] })
  })

  it('switches a skill in one project only', () => {
    const next = withProjectSkills(prefs(), site, { rules: [{ skill: 'pdf', enabled: false }] })
    expect(skillsForStart(next, { harness: claude, repoId: site }).off).toEqual(['pdf'])
    expect(skillsForStart(next, { harness: claude, repoId: app }).off).toEqual([])
    expect(skillsForStart(next, { harness: claude }).off).toEqual([])
  })

  it('lets a rule for one agent win over the rule for all, whatever the order', () => {
    const rules: SkillRule[] = [
      { skill: 'pdf', harness: claude, enabled: true },
      { skill: 'pdf', enabled: false },
    ]
    for (const ordered of [rules, [...rules].reverse()]) {
      expect(skillRuleFor(ordered, 'pdf', claude)).toBe(true)
      expect(skillRuleFor(ordered, 'pdf', 'codex')).toBe(false)
      expect(skillRuleFor(ordered, 'other', claude)).toBeUndefined()
    }
  })

  it('keeps only the profile’s skills, changed by the project’s own rules', () => {
    const next = withProjectSkills(prefs({ profiles: [web] }), site, {
      profileId: 'web',
      rules: [
        { skill: 'deploy', enabled: false },
        { skill: 'notes', harness: claude, enabled: true },
      ],
    })
    expect(skillsForStart(next, { harness: claude, repoId: site })).toEqual({
      off: ['deploy'],
      only: ['design', 'notes'],
    })
    expect(skillsForStart(next, { harness: 'codex', repoId: site }).only).toEqual(['design'])
  })
})

describe('defaults and profiles', () => {
  it('starts a new project with the default and leaves existing ones as they are', () => {
    const next = withDefaultProfile(prefs({ profiles: [web] }), 'web', [site, app])
    expect(projectSkills(next, site).profile).toBeUndefined()
    expect(projectSkills(next, later).profile).toEqual(web)
    // Another change keeps the project that came in between.
    const again = withDefaultProfile(next, '', [site, app, later])
    expect(projectSkills(again, later).profile).toEqual(web)
    expect(projectSkills(again, asRepoId('newest')).profile).toBeUndefined()
  })

  it('keeps the default’s profile when a project first changes a skill', () => {
    const start = prefs({ profiles: [web], defaultProfileId: 'web' })
    const next = withProjectSkills(start, site, { rules: [{ skill: 'design', enabled: false }] })
    expect(projectSkills(next, site)).toEqual({
      profile: web,
      rules: [{ skill: 'design', enabled: false }],
    })
  })

  it('gives every skill back where a deleted profile was used', () => {
    const start = withProjectSkills(prefs({ profiles: [web], defaultProfileId: 'web' }), site, {})
    const next = withoutProfile(start, 'web')
    expect(next).toEqual({
      profiles: [],
      projects: [{ repoId: site, rules: [] }],
      defaultProfileId: '',
    })
  })
})

describe('switching', () => {
  it('stores only what differs from what would hold anyway', () => {
    const off = withSkillRule([], 'pdf', undefined, false, true)
    expect(off).toEqual([{ skill: 'pdf', enabled: false }])
    expect(withSkillRule(off, 'pdf', undefined, true, true)).toEqual([])
    expect(withSkillRule([], 'pdf', undefined, false, false)).toEqual([])
    const one = withSkillRule(off, 'pdf', 'codex', true, true)
    expect(one).toEqual([...off, { skill: 'pdf', harness: 'codex', enabled: true }])
    expect(withSkillRule(one, 'pdf', 'codex', false, true)).toEqual(off)
    expect(withSkillRule(one, 'pdf', undefined, false, true)).toEqual(off)
  })

  it('reads a profile that chooses no tools as one that leaves them alone', () => {
    const read = (profile: object) =>
      SkillPreferences.parse({ profiles: [profile] }).profiles[0]?.tools
    expect(read(web)).toBeUndefined()
    expect(read({ ...web, tools: { mcp: ['browser'] } })).toEqual({
      servers: [],
      mcp: ['browser'],
      plugins: [],
    })
  })

  it('refuses a name another skill could match', () => {
    expect(SkillName.safeParse('team:pdf').success).toBe(true)
    for (const name of ['', '*', 'a?', 'a\nb'])
      expect(SkillName.safeParse(name).success).toBe(false)
  })
})
