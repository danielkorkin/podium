import { describe, expect, it } from 'vitest'
import {
  commandStatusText,
  reviewSections,
  spellOutUnseen,
  worktreeSetupStatus,
} from './command-status'
import {
  approvalContent,
  effectiveProjectCommands,
  isCheckoutRelativePath,
  isEmptyProjectCommands,
  ProjectCommandsOverrides,
  parseProjectCommandsFile,
} from './project-commands'

const read = (value: unknown) => parseProjectCommandsFile(JSON.stringify(value))

describe('the committed file', () => {
  it('reads every form of a command, one or many result paths, and names keys it does not know', () => {
    const file = read({
      version: 1,
      copy: ['.env', '.env'],
      setup: 'bun install',
      run: ['bun run build', 'bun run dev'],
      test: { command: { posix: 'make test' }, results: 'out.xml' },
      lint: 'x',
    })
    if (!file.ok) throw new Error(file.error)
    expect(file.ignored).toEqual(['lint'])
    expect(effectiveProjectCommands(file.file, undefined)).toEqual({
      copy: ['.env'],
      setup: { posix: ['bun install'], windows: ['bun install'] },
      run: { posix: ['bun run build', 'bun run dev'], windows: ['bun run build', 'bun run dev'] },
      test: { posix: ['make test'], windows: [], results: ['out.xml'] },
      setupTimeoutSeconds: 600,
      teardownTimeoutSeconds: 120,
    })
  })

  it.each([
    ['no version', { setup: 'x' }],
    ['a newer version', { version: 2, setup: 'x' }],
    ['a path out of the checkout', { version: 1, copy: ['../.env'] }],
    ['an empty command', { version: 1, setup: ' ' }],
    ['a list', []],
  ])('refuses %s', (_name, value) => {
    expect(read(value).ok).toBe(false)
  })

  it.each([
    '/etc/passwd',
    '..\\x',
    'a/../b',
    'C:\\x',
    '.git/config',
    'a/.GIT/x',
    'a//b',
  ])('%s is not a path in the checkout', (path) => {
    expect(isCheckoutRelativePath(path)).toBe(false)
  })
})

describe('a person’s overrides', () => {
  it('replace a field of the file, stand alone, and change what is approved', () => {
    const file = { setup: 'a', run: 'b' }
    const both = effectiveProjectCommands(file, { setup: 'mine' })
    expect(both.setup?.posix).toEqual(['mine'])
    expect(both.run?.posix).toEqual(['b'])
    expect(approvalContent(both, [])).not.toBe(
      approvalContent(effectiveProjectCommands(file, undefined), []),
    )
    expect(isEmptyProjectCommands(effectiveProjectCommands(undefined, undefined))).toBe(true)
    expect(ProjectCommandsOverrides.safeParse({ setpu: 'typo' }).success).toBe(false)
  })
})

describe('the review', () => {
  it('writes out characters that do not show or reorder the text, and keeps the rest', () => {
    expect(spellOutUnseen('rm\u202e -rf\u200b é\t日本')).toBe(
      'rm⟨U+202E⟩ -rf⟨U+200B⟩ é⟨U+0009⟩日本',
    )
  })

  it('shows every command, path and script in full', () => {
    const commands = effectiveProjectCommands(
      {
        copy: ['.env'],
        setup: { posix: 'p-setup', windows: 'w-setup' },
        run: 'the-run',
        test: { command: 'the-test', results: ['r1.xml', 'r2.xml'] },
        teardown: 'the-teardown',
      },
      undefined,
    )
    const text = JSON.stringify(
      reviewSections({
        hash: 'a'.repeat(64),
        commands,
        scripts: [{ path: 's.sh', sha256: 'b'.repeat(64) }],
        changed: [{ path: 'swapped.sh', change: 'new' }],
        ignored: ['lint'],
      }),
    )
    for (const part of [
      '.env',
      'p-setup',
      'w-setup',
      'the-run',
      'the-test',
      'r1.xml',
      'r2.xml',
      'the-teardown',
      's.sh',
      'swapped.sh  new',
      'b'.repeat(64),
      'lint',
    ])
      expect(text).toContain(part)
  })
})

describe('the setup’s status', () => {
  it('reads as waiting, not failed, until it is approved', () => {
    const text = (code: string) =>
      commandStatusText(worktreeSetupStatus, {
        kind: 'worktree.setup',
        status: 'failed',
        cancelRequested: false,
        error: { code, message: '' },
      })
    expect(text('needs-approval')).toMatchObject({ tone: 'waiting' })
    expect(text('needs-approval').line).toMatch(/^Waiting for your approval/)
    expect(text('command-failed')).toMatchObject({ tone: 'failure' })
  })

  it('a success stays to be read only when a copied file needs a person', () => {
    const keep = (copy: object) => worktreeSetupStatus.keep?.({ copies: [copy as never] })
    expect(keep({ path: '.env', state: 'copied' })).toBe(false)
    expect(keep({ path: '.env', state: 'copied', notIgnored: true })).toBe(true)
    expect(worktreeSetupStatus.detail?.({ copies: [{ path: '.env', state: 'refused' }] })).toEqual([
      'Not copied, not a plain file inside the checkout: .env',
    ])
  })
})
