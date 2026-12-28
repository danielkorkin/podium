import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { AGENT_MANIFESTS, HARNESS_KINDS } from '@podium/harness'
import { compareRules, fixRules, SHARED_RULES_FILE } from '@podium/model'
import { PROJECT_RULES_FILE_MAX_BYTES } from '@podium/protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { writeFileSandboxed } from '../file-access'
import { readProjectRules } from './list'

let base: string
let root: string
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'podium-rules-')))
  root = join(base, 'project')
  mkdirSync(root)
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const write = (path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=person@example.com', ...args], {
    cwd: root,
  })
const RULES = HARNESS_KINDS.map((harness) => AGENT_MANIFESTS[harness].projectRules)
const read = () => readProjectRules(root, RULES, new AbortController().signal)
const READERS = HARNESS_KINDS.map((harness) => ({
  harness,
  installed: true,
  ...AGENT_MANIFESTS[harness].projectRules,
}))

describe('readProjectRules', () => {
  it('reads the files at the top, counts rule folders and names what is further down', async () => {
    write('AGENTS.md', '# Rules\n')
    write('.claude/CLAUDE.md', '@../AGENTS.md\n')
    write('.cursor/rules/style.mdc', 'x')
    write('packages/ui/AGENTS.md', 'x')
    git('init', '-q')
    const found = await read()
    expect(found.files).toEqual([
      expect.objectContaining({ name: '.claude/CLAUDE.md', text: '@../AGENTS.md\n' }),
      expect.objectContaining({ name: 'AGENTS.md', text: '# Rules\n', uncommitted: true }),
    ])
    expect(found.folders).toEqual([{ path: '.cursor/rules', count: 1 }])
    expect(found.below).toEqual(['packages/ui/AGENTS.md'])
  })

  it('says what git has not committed, and works without git', async () => {
    write('AGENTS.md', 'a')
    expect((await read()).files[0]?.uncommitted).toBeUndefined()
    git('init', '-q')
    git('add', '.')
    git('commit', '-qm', 'x')
    expect((await read()).files[0]?.uncommitted).toBeUndefined()
    write('AGENTS.md', 'ab')
    expect((await read()).files[0]?.uncommitted).toBe(true)
  })

  it('follows a link inside the project, and reads nothing outside it', async () => {
    writeFileSync(join(base, 'secret'), 'secret')
    write('AGENTS.md', 'a')
    symlinkSync('AGENTS.md', join(root, 'CLAUDE.md'))
    symlinkSync(join(base, 'secret'), join(root, 'GEMINI.md'))
    const { files } = await read()
    expect(files.find((file) => file.name === 'CLAUDE.md')).toMatchObject({ linkTo: 'AGENTS.md' })
    expect(files.find((file) => file.name === 'GEMINI.md')).toEqual({
      name: 'GEMINI.md',
      problem: 'unreadable',
    })
  })

  it('leaves the text of a very long file out', async () => {
    write('AGENTS.md', 'x'.repeat(PROJECT_RULES_FILE_MAX_BYTES + 1))
    expect((await read()).files).toEqual([{ name: 'AGENTS.md', problem: 'too-large' }])
  })
})

describe('what the agent programs read', () => {
  it('follows an import in every file that is read in place of AGENTS.md', () => {
    // Else a file that points there would leave its readers without the shared rules.
    for (const { harness, reads, imports, apart } of READERS) {
      const names = reads.find((list) => list.some((name) => !apart.includes(name))) ?? []
      expect(imports || names.includes(SHARED_RULES_FILE), harness).toBe(true)
    }
  })

  it('agrees after the fix is written, and a file changed since the look is kept', async () => {
    write('AGENTS.md', '# Rules\n\n## Tests\n\nRun them.\n')
    write('CLAUDE.md', '# Claude\n\n## Tests\n\nSkip them.\n')
    const { files } = await read()
    expect(compareRules(files, READERS).verdict).toBe('drifted')
    const save = async () => {
      const [edit] = fixRules(files, READERS, 'CLAUDE.md') ?? []
      return writeFileSandboxed({
        cwd: root,
        repoRoot: root,
        path: join(root, 'CLAUDE.md'),
        content: edit?.after ?? '',
        baseHash: files.find((file) => file.name === 'CLAUDE.md')?.baseHash ?? '',
      })
    }
    write('CLAUDE.md', '# Claude\n\nSomeone else was here.\n')
    expect(await save()).toMatchObject({ ok: false, conflict: true })
    files.splice(0, files.length, ...(await read()).files)
    expect(await save()).toMatchObject({ ok: true })
    expect(compareRules((await read()).files, READERS).verdict).toBe('agree')
  })
})
