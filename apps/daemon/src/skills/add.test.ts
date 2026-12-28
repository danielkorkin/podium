import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ManagementAccount } from '../harness-management'
import { NO_COMMAND_LINK } from '../machine-commands/kinds'
import { skillAddCommand, skillRemoveCommand } from './add'
import { withOrigins } from './list'
import { localTreeHash, updateLock } from './lock'
import { previewRepository } from './preview'
import { skillFoldersIn } from './repository'

// The repository is a folder here; only the address a person types is of another kind.
const at = vi.hoisted(() => ({ url: '' }))
vi.mock('@podium/model', async (original) => {
  const real = await original<typeof import('@podium/model')>()
  return {
    ...real,
    skillRepository: (text: string) => {
      const source = real.skillRepository(text)
      return source && { ...source, url: at.url }
    },
  }
})

let root: string
let home: string
let repo: string
const SOURCE = 'acme/tools'
const deps = { account: async () => account(), protocols: 'file' }
const account = (): ManagementAccount => ({ home, machineEnv: {} })
const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
    {
      encoding: 'utf8',
    },
  ).trim()
const write = (base: string, path: string, text: string): void => {
  const file = join(base, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}
const skill = (name: string, body = 'Do it.') =>
  `---\nname: ${name}\ndescription: About ${name}\n---\n${body}\n`
const commit = (): string => {
  git('add', '-A')
  git('commit', '-qm', 'x')
  return git('rev-parse', 'HEAD')
}
const context = (repeated = false) => ({
  ...NO_COMMAND_LINK,
  commandId: 'c',
  partition: 'p',
  signal: new AbortController().signal,
  repeated,
})
const add = (commit: string, folders: string[], more: object = {}) =>
  skillAddCommand(deps).run({ source: SOURCE, commit, folders, ...more }, context())
const remove = (name: string, more: object = {}) =>
  skillRemoveCommand(deps).run({ name, ...more }, context())
const preview = (more: object = {}) =>
  previewRepository({ source: SOURCE, ...more }, account(), new AbortController().signal, {
    protocols: 'file',
    checks: async () => [{ by: 'Scan', status: 'pass', summary: 'Fine' }],
  })
const lock = (path = join(home, '.agents/.skill-lock.json')) =>
  JSON.parse(readFileSync(path, 'utf8'))

beforeEach(() => {
  vi.stubEnv('XDG_STATE_HOME', '')
  root = realpathSync(mkdtempSync(join(tmpdir(), 'podium-skill-add-')))
  home = join(root, 'home')
  repo = join(root, 'repo')
  mkdirSync(join(home, '.claude'), { recursive: true })
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  git('config', 'uploadpack.allowFilter', 'true')
  git('config', 'uploadpack.allowAnySHA1InWant', 'true')
  at.url = `file://${repo}`
  write(repo, 'skills/review/SKILL.md', skill('review'))
  write(repo, 'skills/review/scripts/run.sh', '#!/bin/sh\necho hi\n')
  chmodSync(join(repo, 'skills/review/scripts/run.sh'), 0o755)
  write(repo, 'skills/draw/SKILL.md', skill('draw'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

it('finds skill folders, not the ones inside a skill', () => {
  expect(
    skillFoldersIn([
      'README.md',
      '.claude/skills/c/SKILL.md',
      'skills/b/SKILL.md',
      'skills/b/examples/x/SKILL.md',
      'node_modules/p/SKILL.md',
      'SKILL.md',
    ]),
  ).toEqual(['', 'skills/b', '.claude/skills/c'])
  expect(skillFoldersIn(['a/x/SKILL.md', 'ab/y/SKILL.md'], 'a')).toEqual(['a/x'])
})

it('adds one copy, links Claude Code to it and records where it is from', async () => {
  const head = commit()
  expect(await add(head, ['skills/review'])).toEqual({
    state: 'succeeded',
    result: { added: ['review'] },
  })
  const target = join(home, '.agents/skills/review')
  expect(readdirSync(join(home, '.agents/skills'))).toEqual(['review'])
  expect(lstatSync(join(target, 'scripts/run.sh')).mode & 0o100).toBeTruthy()
  expect(realpathSync(join(home, '.claude/skills/review'))).toBe(target)
  expect(lstatSync(join(home, '.claude/skills/review')).isSymbolicLink()).toBe(true)
  // Git's own id, which `npx skills` compares with the repository.
  const tree = git('rev-parse', 'HEAD:skills/review')
  expect(await localTreeHash(target)).toBe(tree)
  expect(lock()).toMatchObject({
    version: 3,
    skills: {
      review: {
        source: SOURCE,
        sourceType: 'github',
        commit: head,
        skillPath: 'skills/review/SKILL.md',
        skillFolderHash: tree,
      },
    },
  })
  // Running it again, as after a restart, changes nothing.
  expect(await add(head, ['skills/review'])).toMatchObject({ result: { added: ['review'] } })
})

it('adds to a project, with the project’s own lock file', async () => {
  const project = join(root, 'project')
  mkdirSync(project)
  await add(commit(), ['skills/draw', 'skills/review'], { projectPath: project })
  expect(readdirSync(join(project, '.claude/skills')).sort()).toEqual(['draw', 'review'])
  expect(existsSync(join(home, '.agents'))).toBe(false)
  const { version, skills } = lock(join(project, 'skills-lock.json'))
  expect(version).toBe(2)
  expect(skills.draw.computedHash).toMatch(/^[0-9a-f]{64}$/)
  expect(
    await add(git('rev-parse', 'HEAD'), ['skills/draw'], { projectPath: '/nowhere' }),
  ).toMatchObject({ state: 'failed', reason: 'project-missing' })
})

it('updates its own skill, and keeps one that was changed or is another', async () => {
  const mine = join(home, '.agents/skills/draw/SKILL.md')
  write(home, '.agents/skills/draw/SKILL.md', skill('draw', 'My own.'))
  await add(commit(), ['skills/review'])
  write(repo, 'skills/review/SKILL.md', skill('review', 'Do it better.'))
  const next = commit()
  const here = async () =>
    Object.fromEntries((await preview()).skills.map((s) => [s.name, s.here?.global]))
  expect(await here()).toEqual({ review: 'older', draw: 'other' })
  expect(await add(next, ['skills/review', 'skills/draw'])).toEqual({
    state: 'succeeded',
    result: { added: ['review'], kept: ['draw'] },
  })
  expect(readFileSync(mine, 'utf8')).toContain('My own.')
  expect(await here()).toEqual({ review: 'same', draw: 'other' })

  const review = join(home, '.agents/skills/review/SKILL.md')
  writeFileSync(review, skill('review', 'Edited.'))
  write(repo, 'skills/review/SKILL.md', skill('review', 'Best.'))
  const last = commit()
  expect(await here()).toMatchObject({ review: 'changed' })
  expect(await add(last, ['skills/review'])).toMatchObject({ result: { kept: ['review'] } })
  expect(readFileSync(review, 'utf8')).toContain('Edited.')
  await add(last, ['skills/review'], { replace: true })
  expect(readFileSync(review, 'utf8')).toContain('Best.')
})

it('says when an agent keeps its own skill of the same name', async () => {
  const head = commit()
  await add(head, ['skills/review'])
  rmSync(join(home, '.claude/skills/review'))
  write(home, '.claude/skills/review/SKILL.md', skill('review', 'Mine for Claude.'))
  const { result } = (await add(head, ['skills/review'])) as { result: { notes: string[] } }
  expect(result.notes[0]).toContain('keeps using it')
  expect(readFileSync(join(home, '.claude/skills/review/SKILL.md'), 'utf8')).toContain('Mine')
})

it('leaves out links, and adds only the commit that was looked at', async () => {
  symlinkSync('/etc/passwd', join(repo, 'skills/review/secrets'))
  const head = commit()
  write(repo, 'skills/review/SKILL.md', skill('review', 'Something else.'))
  commit()
  await add(head, ['skills/review'])
  const target = join(home, '.agents/skills/review')
  expect(readdirSync(target).sort()).toEqual(['SKILL.md', 'scripts'])
  expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toContain('Do it.')
  expect(await add(head, ['skills/none'])).toMatchObject({ state: 'failed', reason: 'not-found' })
  expect(await add('0'.repeat(40), ['skills/review'])).toMatchObject({
    state: 'failed',
    reason: 'download',
  })
})

it('previews a list, or one skill with its text, files and checks', async () => {
  const head = commit()
  const all = await preview({ listed: true })
  expect(all).toMatchObject({ label: SOURCE, commit: head })
  expect(all.skills.map((s) => s.name)).toEqual(['draw', 'review'])
  expect(all.opened).toBeUndefined()
  const one = await preview({ skill: 'review', listed: true })
  expect(one.opened).toMatchObject({
    folder: 'skills/review',
    files: ['SKILL.md', 'scripts/run.sh'],
    checks: [{ by: 'Scan' }],
  })
  expect(one.opened?.text).toContain('Do it.')
  // A private repository's name goes to no catalogue.
  expect((await preview({ skill: 'review' })).opened?.checks).toBeUndefined()
  expect(await preview({ skill: 'gone' })).toMatchObject({ missing: 'gone' })
  // It left nothing behind.
  expect(existsSync(join(home, '.agents'))).toBe(false)
})

it('removes only what was added, and asks first when it was changed', async () => {
  await add(commit(), ['skills/review'])
  write(home, '.agents/skills/own/SKILL.md', skill('own'))
  expect(await remove('own')).toMatchObject({ state: 'failed', reason: 'not-added' })
  write(home, '.agents/skills/review/notes.md', 'mine')
  expect(await remove('review')).toMatchObject({ state: 'failed', reason: 'changed' })
  expect(await remove('review', { evenIfChanged: true })).toMatchObject({ state: 'succeeded' })
  expect(readdirSync(join(home, '.agents/skills'))).toEqual(['own'])
  expect(readdirSync(join(home, '.claude/skills'))).toEqual([])
  expect(lock().skills).toEqual({})
})

it('keeps what else a lock file says, and leaves one it does not know alone', async () => {
  const path = join(home, '.agents/.skill-lock.json')
  write(home, '.agents/.skill-lock.json', '{"version":3,"skills":{},"dismissed":{"x":true}}')
  expect(await updateLock(path, false, (skills) => (skills.a = { source: 'b' }))).toBe(true)
  expect(lock()).toEqual({ version: 3, skills: { a: { source: 'b' } }, dismissed: { x: true } })
  writeFileSync(path, '{"version":9,"skills":{}}')
  expect(await updateLock(path, false, (skills) => (skills.a = {}))).toBe(false)
  expect(lock()).toEqual({ version: 9, skills: {} })
  const { result } = (await add(commit(), ['skills/draw'])) as { result: { notes: string[] } }
  expect(result.notes[0]).toContain('does not know the format')
})

it('says in the list where an added skill is from, and nothing of the others', async () => {
  await add(commit(), ['skills/review'])
  const at = (path: string) => ({
    name: 'review',
    description: '',
    scope: 'global' as const,
    source: 'folder' as const,
    path,
    agents: ['codex'],
  })
  const added = {
    label: SOURCE,
    source: 'https://github.com/acme/tools/tree/HEAD/skills/review',
  }
  const listed = await withOrigins(
    [
      at(join(home, '.agents/skills/review/SKILL.md')),
      at(join(home, '.claude/skills/review/SKILL.md')),
      at(join(home, '.agents/skills/mine/SKILL.md')),
    ],
    account(),
    undefined,
  )
  expect(listed.map((skill) => skill.added)).toEqual([added, added, undefined])
})

it('takes a copy without metadata.json, as `npx skills` adds it, for the same version', async () => {
  write(repo, 'skills/review/metadata.json', '{}')
  const at = commit()
  await add(at, ['skills/review'])
  rmSync(join(home, '.agents/skills/review/metadata.json'))
  const answer = await preview({ skill: 'review' })
  expect(answer.skills.find((skill) => skill.name === 'review')?.here).toEqual({ global: 'same' })
})
