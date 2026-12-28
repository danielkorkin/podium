import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import type { SkillFolder } from '@podium/harness'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { skillFrontmatter } from './frontmatter'
import { collectSkills, projectSubfolders, type SkillSource } from './list'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'podium-skills-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function skill(path: string, front: string): void {
  const file = join(root, path, 'SKILL.md')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `---\n${front}\n---\nDo the thing.\n`)
}

const source = (
  harness: string,
  namedBy: 'folder' | 'frontmatter',
  global: string[],
  project: string[] = [],
  nested = false,
): SkillSource => ({
  harness,
  skills: { namedBy, nested },
  folders: [
    ...project.map(
      (dir) => ({ dir: join(root, dir), scope: 'project', source: 'folder' }) as const,
    ),
    ...global.map((dir) => ({ dir: join(root, dir), scope: 'global', source: 'folder' }) as const),
  ],
})
const pluginSource = (namedBy: 'folder' | 'frontmatter', ...folders: Partial<SkillFolder>[]) => ({
  harness: 'claude-code',
  skills: { namedBy, nested: false },
  folders: folders.map((folder) => ({
    scope: 'global' as const,
    source: 'plugin' as const,
    plugin: 'kit',
    prefix: 'kit:',
    ...folder,
    dir: join(root, folder.dir as string),
  })),
})

const list = (...sources: SkillSource[]) => collectSkills(sources, new AbortController().signal)

describe('skillFrontmatter', () => {
  it('reads plain, quoted and folded values', () => {
    expect(skillFrontmatter('---\nname: pdf\ndescription: Reads PDFs: all\n---\n')).toEqual({
      name: 'pdf',
      description: 'Reads PDFs: all',
    })
    expect(skillFrontmatter('---\nname: "pdf"\ndescription: >-\n  one\n  two\nx: y\n---')).toEqual({
      name: 'pdf',
      description: 'one two',
    })
    expect(
      skillFrontmatter('---\nargument-hint: "[pr]"\nuser-invocable: false\nmodel: x\n---\n'),
    ).toEqual({ 'argument-hint': '[pr]', 'user-invocable': 'false' })
    expect(skillFrontmatter('no frontmatter')).toEqual({})
  })
})

describe('collectSkills', () => {
  it('lists one entry per name and scope, with every agent that reads it', async () => {
    skill('shared/pdf', 'name: pdf\ndescription: Reads PDFs')
    skill('proj/pdf', 'name: pdf')
    const { skills } = await list(
      source('codex', 'frontmatter', ['shared'], ['proj']),
      source('opencode', 'frontmatter', ['shared']),
    )
    expect(skills).toEqual([
      expect.objectContaining({
        name: 'pdf',
        scope: 'global',
        description: 'Reads PDFs',
        agents: ['codex', 'opencode'],
      }),
      expect.objectContaining({ name: 'pdf', scope: 'project', agents: ['codex'] }),
    ])
  })

  it('names a skill as each agent does', async () => {
    skill('s/folder-name', 'name: other-name')
    const { skills } = await list(
      source('claude-code', 'folder', ['s']),
      source('codex', 'frontmatter', ['s']),
    )
    expect(skills.map((s) => [s.name, s.agents])).toEqual([
      ['folder-name', ['claude-code']],
      ['other-name', ['codex']],
    ])
  })

  it('follows linked folders, skips hidden ones, and looks deeper only where the agent does', async () => {
    skill('elsewhere/linked', 'name: linked')
    skill('s/.trash/old', 'name: old')
    skill('s/group/deep', 'name: deep')
    symlinkSync(join(root, 'elsewhere/linked'), join(root, 's/linked'))
    const { skills } = await list(
      source('claude-code', 'folder', ['s', 'missing']),
      source('codex', 'frontmatter', ['s'], [], true),
    )
    expect(skills.map((s) => [s.name, s.agents])).toEqual([
      ['deep', ['codex']],
      ['linked', ['claude-code', 'codex']],
    ])
  })

  it('names a plugin’s skills as Claude does: by folder, by file, or by its one SKILL.md', async () => {
    skill('kit/skills/fold', 'name: fold-front')
    skill('kit/direct', 'name: direct-front')
    skill('single/1.0.0', 'name: only')
    for (const path of ['kit/commands/ship.md', 'kit/commands/db/reset.md']) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), '---\ndescription: A command\n---\n')
    }
    const { skills } = await list(
      pluginSource(
        'folder',
        { dir: 'kit/skills' },
        { dir: 'kit/direct' },
        { dir: 'kit/commands', holds: 'commands' },
        { dir: 'single/1.0.0', holds: 'one', plugin: 'single', prefix: 'single:' },
        // A plugin without skills: its other folders are not searched.
        { dir: 'kit', holds: 'one', plugin: 'none', prefix: 'none:' },
      ),
    )
    expect(skills.map((s) => [s.name, s.source, s.plugin])).toEqual([
      ['kit:db:reset', 'plugin', 'kit'],
      ['kit:direct-front', 'plugin', 'kit'],
      ['kit:fold', 'plugin', 'kit'],
      ['kit:ship', 'plugin', 'kit'],
      ['single:only', 'plugin', 'single'],
    ])
  })

  it('adds what a program names itself, and marks what its own config has off', async () => {
    skill('s/pdf', 'name: pdf')
    const path = join(root, 's/pdf/SKILL.md')
    const { skills } = await list({
      ...source('opencode', 'frontmatter', ['s']),
      reported: [
        { name: 'pdf', description: '', source: 'folder', path },
        { name: 'from-web', description: 'W', source: 'folder', path: '/cache/from-web/SKILL.md' },
        { name: 'customize', description: 'C', source: 'builtin', path: '' },
      ],
      switchedOff: ['pdf', 'not-here'],
    })
    expect(skills.map((s) => [s.name, s.source, s.scope, s.offIn])).toEqual([
      ['customize', 'builtin', 'global', undefined],
      ['from-web', 'folder', 'global', undefined],
      ['pdf', 'folder', 'global', ['opencode']],
    ])
  })

  it('takes loose files, flat commands and a folder that is itself a skill', async () => {
    skill('named', 'name: itself')
    skill('named/inner', 'name: inner')
    mkdirSync(join(root, 'loose/deeper'), { recursive: true })
    for (const file of ['note', 'deeper/hidden'])
      writeFileSync(join(root, `loose/${file}.md`), '---\nname: loose-note\n---\n')
    const base = source('pi', 'frontmatter', ['named'])
    const { skills } = await list({
      ...base,
      folders: [
        ...base.folders,
        { dir: join(root, 'loose'), scope: 'global', source: 'folder', holds: 'files' },
        { dir: join(root, 'loose'), scope: 'global', source: 'command', holds: 'files' },
      ],
    })
    expect(skills.map((s) => [s.name, s.source])).toEqual([
      ['inner', 'folder'],
      ['itself', 'folder'],
      ['loose-note', 'folder'],
      ['note', 'command'],
    ])
    // Claude goes by the folder's name, so a file beside the others names nothing.
    const claude = await list(source('claude-code', 'folder', ['named']))
    expect(claude.skills.map((s) => s.name)).toEqual(['inner'])
  })

  it('passes over the names a config leaves out', async () => {
    for (const name of ['a', 'b', 'c']) skill(`s/${name}`, `name: ${name}`)
    const base = source('antigravity', 'frontmatter', [])
    const folder = { dir: join(root, 's'), scope: 'global', source: 'folder' } as const
    const names = async (more: Partial<SkillFolder>) =>
      (await list({ ...base, folders: [{ ...folder, ...more }] })).skills.map((s) => s.name)
    expect(await names({ except: ['b'] })).toEqual(['a', 'c'])
    expect(await names({ only: ['b'] })).toEqual(['b'])
  })
})

describe('projectSubfolders', () => {
  const find = async (dirs: string[]) =>
    (await projectSubfolders(root, dirs, new AbortController().signal))
      .map(({ dir, under }) => [relative(root, dir), under])
      .sort()

  it('finds folders below the top, not the top, ignored ones or other worktrees', async () => {
    const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd })
    git(root, 'init', '-q')
    writeFileSync(join(root, '.gitignore'), 'node_modules\n')
    skill('.claude/skills/top', 'name: top')
    skill('apps/web/.claude/skills/a', 'name: a')
    skill('apps/web/.claude/skills/b', 'name: b')
    skill('apps/web/.agents/skills/c', 'name: c')
    skill('node_modules/x/.claude/skills/d', 'name: d')
    skill('.claude/worktrees/w/apps/.claude/skills/e', 'name: e')
    git(join(root, '.claude/worktrees/w'), 'init', '-q')
    expect(await find(['.claude/skills', '.agents/skills'])).toEqual([
      ['apps/web/.agents/skills', '.agents/skills'],
      ['apps/web/.claude/skills', '.claude/skills'],
    ])
  })

  it('finds none without git', async () => {
    skill('apps/.claude/skills/a', 'name: a')
    expect(await find(['.claude/skills'])).toEqual([])
  })
})
