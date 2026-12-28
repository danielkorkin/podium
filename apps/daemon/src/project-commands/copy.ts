/**
 * THE COPY LIST (POD-18): files such as `.env`, which git does not carry, from the main checkout
 * into a new worktree. A file that is there already is never overwritten. Neither end may leave
 * its checkout through a link. What is reported is the path and what happened to it: the contents
 * go nowhere but the copy, and {@link copiedSecrets} takes their values out of command output.
 */
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { WorktreeSetupCopy } from '@podium/protocol/daemon'
import { type GitRunner, runGit } from '../git/run-git'
import { mayCreateInsideCheckout, resolveInsideCheckout } from './checkout-path'

const exists = async (path: string): Promise<boolean> =>
  (await lstat(path).catch(() => undefined)) !== undefined

async function copyOne(
  from: string,
  to: string,
  path: string,
): Promise<WorktreeSetupCopy['state']> {
  const target = join(to, path)
  if (await exists(target)) return 'kept'
  if (!(await exists(join(from, path)))) return 'missing'
  const source = await resolveInsideCheckout(from, path)
  if (source === undefined || !(await mayCreateInsideCheckout(to, path))) return 'refused'
  await mkdir(dirname(target), { recursive: true })
  try {
    await copyFile(source, target, constants.COPYFILE_EXCL)
    return 'copied'
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EEXIST' ? 'kept' : 'refused'
  }
}

export async function copyListedFiles(
  input: {
    readonly mainCheckout: string
    readonly worktreePath: string
    readonly paths: readonly string[]
  },
  git: GitRunner = runGit,
): Promise<WorktreeSetupCopy[]> {
  const copies: WorktreeSetupCopy[] = []
  for (const path of input.paths) {
    const state = await copyOne(input.mainCheckout, input.worktreePath, path)
    copies.push({ path, state })
  }
  const added = copies.filter((copy) => copy.state === 'copied').map((copy) => copy.path)
  if (added.length === 0) return copies
  // What git shows as untracked is what an agent's `git add` would take.
  const listed = await git(
    ['--literal-pathspecs', 'ls-files', '-z', '--others', '--exclude-standard', '--', ...added],
    input.worktreePath,
  )
  const open = new Set(listed.stdout.split('\0').filter(Boolean))
  return copies.map((copy) => (open.has(copy.path) ? { ...copy, notIgnored: true } : copy))
}

const SECRET_FILE_MAX_BYTES = 256 * 1024
/** A shorter value ("true", "3000") is no secret, and hiding it would garble the output. */
const SECRET_MIN_CHARS = 8

/** The values a copied file holds: what follows `=`, and each other long line (a key file). */
export async function copiedSecrets(
  worktreePath: string,
  copies: readonly WorktreeSetupCopy[],
): Promise<string[]> {
  const found = new Set<string>()
  for (const copy of copies) {
    if (copy.state !== 'copied' && copy.state !== 'kept') continue
    const path = await resolveInsideCheckout(worktreePath, copy.path)
    if (path === undefined || (await stat(path)).size > SECRET_FILE_MAX_BYTES) continue
    for (const line of (await readFile(path, 'utf8')).split(/\r?\n/u)) {
      const text = line.trim()
      if (text === '' || text.startsWith('#')) continue
      const assigned = /^(?:export\s+)?[\w.-]+\s*[=:]\s*(.*)$/u.exec(text)?.[1]
      const value = (assigned ?? text).replace(/^(["'])(.*)\1$/u, '$2')
      if (value.length >= SECRET_MIN_CHARS) found.add(value)
    }
  }
  return [...found].sort((a, b) => b.length - a.length)
}

/** `text` with every one of `secrets` replaced. */
export const withoutSecrets = (text: string, secrets: readonly string[]): string =>
  secrets.reduce((kept, secret) => kept.replaceAll(secret, '[hidden]'), text)
