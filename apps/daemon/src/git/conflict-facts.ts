/**
 * WHAT A STOPPED REBASE STOPPED ON (POD-14): the files with conflicts, and the commits of both
 * sides that touched them. Read while the rebase is in progress, because git forgets it after.
 *
 * It only reads, and it never fails the command that asks: when git cannot say, there are no
 * facts, and the reader is told so.
 */
import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import {
  CONFLICT_COMMITS_MAX,
  CONFLICT_FILES_MAX,
  CONFLICT_REF_MAX_LENGTH,
  CONFLICT_REFS_MAX,
  CONFLICT_TIPS_MAX,
  type ConflictCommit,
  type GitConflictAnswer,
  type IssueConflictFacts,
} from '@podium/protocol/daemon'
import type { GitRunner } from './run-git'

const SHA = /^[0-9a-f]{40,64}$/
const REF = '(?:[A-Z][A-Z0-9]*-|#)\\d+'

/** The issues a commit says it belongs to. A bare mention in its text is not one of them. */
export function issueRefsOf(message: string): string[] {
  const refs: string[] = []
  for (const line of message.matchAll(new RegExp(`^Podium-Issue:[ \\t]*(${REF})[ \\t]*$`, 'gim')))
    refs.push(line[1] as string)
  for (const tag of message.matchAll(/\[([A-Z][A-Z0-9]*-\d+)\]/g)) refs.push(tag[1] as string)
  // `Fix the menu (POD-9)`: only at the end of the subject.
  const end = message.split('\n', 1)[0]?.match(/\(([A-Z][A-Z0-9]*-\d+)\)\s*$/)
  if (end) refs.push(end[1] as string)
  return [...new Set(refs)].filter((ref) => ref.length <= CONFLICT_REF_MAX_LENGTH)
}

export async function readConflictFacts(
  git: GitRunner,
  worktree: string,
): Promise<IssueConflictFacts | undefined> {
  try {
    return await read(git, worktree)
  } catch {
    return undefined
  }
}

/** The branch whose rebase is stopped in `worktree`: meanwhile its HEAD is detached. */
export async function branchBeingRebased(
  git: GitRunner,
  worktree: string,
): Promise<string | undefined> {
  const name = (await noteText(git, worktree, 'head-name'))?.text
  return name?.startsWith('refs/heads/') ? name.slice('refs/heads/'.length) : undefined
}

/** What `git.conflict` answers: the rebase stopped in `worktree` now, and what it stands at. */
export async function readConflictNow(
  git: GitRunner,
  worktree: string,
): Promise<GitConflictAnswer> {
  const [from, onto] = [
    await rebaseNote(git, worktree, 'orig-head'),
    await rebaseNote(git, worktree, 'onto'),
  ]
  if (!from || !onto) return { rebase: null }
  const branch = await branchBeingRebased(git, worktree)
  const facts = await readConflictFacts(git, worktree)
  return {
    rebase: {
      ...(branch && branch.length <= 1024 ? { branch } : {}),
      from: from.text,
      onto: onto.text,
      startedAt: onto.writtenAt,
    },
    ...(facts ? { facts } : {}),
  }
}

/**
 * How a rebase that stopped on a conflict is now. `onto` is the commit it was putting `branch` onto;
 * without it (an older record) the tip of `parent` stands in, which may have moved since, so then
 * only a branch that holds it has an answer. `undefined`: git could not say.
 */
export async function conflictEnding(
  git: GitRunner,
  worktree: string,
  of: { readonly branch: string; readonly parent: string; readonly onto?: string | undefined },
): Promise<'finished' | 'aborted' | 'stopped' | undefined> {
  const inProgress = await noteText(git, worktree, 'onto')
  if (inProgress) {
    const being = await branchBeingRebased(git, worktree)
    if (being === undefined || being === of.branch) return 'stopped'
  }
  const onto = of.onto !== undefined && SHA.test(of.onto) ? of.onto : undefined
  // Counted, not `merge-base --is-ancestor`: its "no" and its errors are both a failure here.
  const missing = await git(
    ['rev-list', '--count', `refs/heads/${of.branch}..${onto ?? `refs/heads/${of.parent}`}`, '--'],
    worktree,
  )
  if (!missing.ok) return undefined
  if (missing.stdout.trim() === '0') return 'finished'
  return onto === undefined ? undefined : 'aborted'
}

async function read(git: GitRunner, cwd: string): Promise<IssueConflictFacts | undefined> {
  const unmerged = await git(['diff', '--name-only', '--diff-filter=U', '-z'], cwd)
  if (!unmerged.ok) return undefined
  const files = [...new Set(unmerged.stdout.split('\0'))].filter(
    (path) => path !== '' && path.length <= 4096,
  )
  const named = files.slice(0, CONFLICT_FILES_MAX)
  // The rebase's own notes: where the branch was, and what it is put on.
  const ours = (await rebaseNote(git, cwd, 'orig-head'))?.text
  const theirs = (await rebaseNote(git, cwd, 'onto'))?.text
  const stopped = (
    await git(['rev-parse', '--verify', '--quiet', 'REBASE_HEAD'], cwd)
  ).stdout.trim()
  const none = { commits: [], count: 0 }
  const both = ours !== undefined && theirs !== undefined && named.length > 0
  const mine = both ? await touching(git, cwd, theirs, ours, named) : none
  const other = both ? await touching(git, cwd, ours, theirs, named) : none
  return {
    files: named,
    fileCount: files.length,
    ours: mine.commits,
    oursCount: mine.count,
    theirs: both ? await withTips(git, cwd, ours, theirs, other.commits) : [],
    theirsCount: other.count,
    ...(SHA.test(stopped) ? { stoppedAt: stopped } : {}),
    ...(theirs === undefined ? {} : { onto: theirs }),
  }
}

interface RebaseNote {
  readonly text: string
  /** The rebase writes its notes once, as it begins. */
  readonly writtenAt: number
}

async function noteText(
  git: GitRunner,
  cwd: string,
  name: string,
): Promise<RebaseNote | undefined> {
  for (const folder of ['rebase-merge', 'rebase-apply']) {
    const at = (await git(['rev-parse', '--git-path', `${folder}/${name}`], cwd)).stdout.trim()
    if (at === '') continue
    const file = isAbsolute(at) ? at : join(cwd, at)
    try {
      const text = (await readFile(file, 'utf8')).trim()
      if (text !== '') return { text, writtenAt: Math.floor((await stat(file)).mtimeMs) }
    } catch {
      // Not that kind of rebase, or none.
    }
  }
  return undefined
}

/** A note that holds a commit. */
async function rebaseNote(
  git: GitRunner,
  cwd: string,
  name: string,
): Promise<RebaseNote | undefined> {
  const note = await noteText(git, cwd, name)
  return note && SHA.test(note.text) ? note : undefined
}

/** The commits in `to` and not in `from` that touched `files`, newest first. */
async function touching(
  git: GitRunner,
  cwd: string,
  from: string,
  to: string,
  files: readonly string[],
): Promise<{ commits: ConflictCommit[]; count: number }> {
  const res = await git(
    [
      '--literal-pathspecs',
      'log',
      '-z',
      '--no-show-signature',
      '--format=%H%n%B',
      `${from}..${to}`,
      '--',
      ...files,
    ],
    await topOf(git, cwd),
  )
  if (!res.ok) return { commits: [], count: 0 }
  const entries = res.stdout.split('\0').filter((entry) => entry.trim() !== '')
  const commits = entries.slice(0, CONFLICT_COMMITS_MAX).map((entry): ConflictCommit => {
    const line = entry.indexOf('\n')
    const message = line < 0 ? '' : entry.slice(line + 1).trim()
    const refs = issueRefsOf(message)
    return {
      sha: (line < 0 ? entry : entry.slice(0, line)).trim(),
      subject: (message.split('\n', 1)[0] ?? '').slice(0, 300),
      ...(refs.length > 0 ? { refs: refs.slice(0, CONFLICT_REFS_MAX) } : {}),
      ...(refs.length > CONFLICT_REFS_MAX ? { moreRefs: true as const } : {}),
    }
  })
  return { commits, count: entries.length }
}

/** Conflicted paths are relative to the top of the worktree, so git is asked from there. */
async function topOf(git: GitRunner, cwd: string): Promise<string> {
  const top = await git(['rev-parse', '--show-toplevel'], cwd)
  return top.ok && top.stdout.trim() !== '' ? top.stdout.trim() : cwd
}

/** For commits that name no issue: the issue branches that end at or after each of them. */
async function withTips(
  git: GitRunner,
  cwd: string,
  from: string,
  to: string,
  commits: ConflictCommit[],
): Promise<ConflictCommit[]> {
  if (commits.every((commit) => commit.refs)) return commits
  // First parents only: the line landings moved along. Oldest first.
  const line = await git(['rev-list', '--reverse', '--first-parent', `${from}..${to}`], cwd)
  const heads = await git(
    ['for-each-ref', '--format=%(objectname) %(refname:short)', 'refs/heads/issue/'],
    cwd,
  )
  if (!line.ok || !heads.ok) return commits
  const place = new Map(
    line.stdout
      .trim()
      .split('\n')
      .map((sha, index) => [sha, index]),
  )
  const tips = heads.stdout
    .split('\n')
    .flatMap((row) => {
      const space = row.indexOf(' ')
      const sha = row.slice(0, space)
      const at = place.get(sha)
      return space < 0 || at === undefined ? [] : [{ at, sha, branch: row.slice(space + 1) }]
    })
    .sort((a, b) => a.at - b.at)
  return commits.map((commit) => {
    const at = place.get(commit.sha)
    if (commit.refs || at === undefined) return commit
    const later = tips.filter((tip) => tip.at >= at && tip.branch.length <= 1024)
    return later.length === 0
      ? commit
      : {
          ...commit,
          tips: later.slice(0, CONFLICT_TIPS_MAX).map(({ branch, sha }) => ({ branch, sha })),
          ...(later.length > CONFLICT_TIPS_MAX ? { moreTips: true as const } : {}),
        }
  })
}
