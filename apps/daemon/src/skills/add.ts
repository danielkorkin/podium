/**
 * SKILLS PUT IN THE AGENT SKILL FOLDERS, AND TAKEN OUT AGAIN (`skill.add`, `skill.remove`).
 *
 * One copy goes in `.agents/skills`, which most agents read; an agent that does not (Claude Code)
 * gets a link to it in its own folder, as `npx skills add` does. The files are those of the
 * commit the person looked at. Nothing in them runs here.
 *
 * NOTHING OF THE PERSON'S IS LOST UNASKED: a skill of the same name that did not come from this
 * repository, or was changed by hand since, is kept unless the command says to replace it; and
 * only a skill the lock file names can be removed. Every step can run again, so a command cut
 * short by a restart is repeated.
 */
import { randomBytes } from 'node:crypto'
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  unlink,
} from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { AGENT_MANIFESTS, HARNESS_KINDS } from '@podium/harness'
import { type SkillRepository, skillFolderName, skillRepository } from '@podium/model'
import {
  SkillAddCommandBody,
  type SkillCommandResult,
  type SkillHere,
  SkillRemoveCommandBody,
} from '@podium/protocol'
import { type ManagementAccount, managementAccountFor } from '../harness-management'
import type {
  CommandKindDefinition,
  CommandKinds,
  CommandRunOutcome,
} from '../machine-commands/kinds'
import {
  isFrom,
  isUnchanged,
  type LockEntry,
  localTreeHash,
  lockEntries,
  lockEntry,
  lockPath,
  skillsHash,
  treeHash,
  updateLock,
} from './lock'
import {
  type FetchedRepository,
  RepositoryError,
  type TreeEntry,
  withRepository,
} from './repository'

/** Where skills go for one project, or for the person. */
export interface SkillPlace {
  readonly project: boolean
  /** `.agents/skills`: the one copy. */
  readonly base: string
  /** The folders of agents that do not read it, each with a link. */
  readonly links: readonly { readonly dir: string; readonly agent: string }[]
  readonly lock: string
}

const isDir = async (path: string): Promise<boolean> =>
  (await stat(path).catch(() => undefined))?.isDirectory() === true
const real = (path: string): Promise<string> => realpath(path).catch(() => path)
const present = async (path: string) => await lstat(path).catch(() => undefined)

export async function skillPlace(
  account: ManagementAccount,
  projectPath: string | undefined,
): Promise<SkillPlace> {
  const { home } = account
  const base = join(projectPath ?? home, '.agents', 'skills')
  const links: { dir: string; agent: string }[] = []
  for (const kind of HARNESS_KINDS) {
    const { skills, descriptor } = AGENT_MANIFESTS[kind]
    const scope = managementAccountFor(account, kind)
    const dirs = projectPath
      ? skills.projectDirs.map((dir) => join(projectPath, ...dir.split('/')))
      : skills.globalDirs(scope.home, scope.roots)
    const [dir] = dirs
    if (!dir || dirs.includes(base) || links.some((link) => link.dir === dir)) continue
    // An agent program this person never ran has no folder yet, and gets none.
    if (projectPath || (await isDir(dirname(dir))))
      links.push({ dir, agent: descriptor.shortLabel })
  }
  return { project: projectPath !== undefined, base, links, lock: lockPath({ home, projectPath }) }
}

/**
 * Git's ids of a skill's files as they may be here: `npx skills` leaves out `metadata.json`, and
 * a skill it added is no less up to date for that.
 */
export const treesOf = (files: readonly TreeEntry[]): readonly string[] => [
  treeHash(files),
  treeHash(files.filter((file) => file.path.split('/').at(-1) !== 'metadata.json')),
]

/** What has the skill's name in `place` now, against the repository's files. */
export async function skillHere(
  place: SkillPlace,
  entries: ReadonlyMap<string, LockEntry>,
  key: string,
  source: SkillRepository,
  trees: readonly string[],
): Promise<SkillHere | undefined> {
  for (const dir of [place.base, ...place.links.map((link) => link.dir)]) {
    const path = join(dir, key)
    if (!(await present(path))) continue
    if (!(await isDir(path))) return 'other'
    if (trees.includes(await localTreeHash(path))) return 'same'
    const entry = entries.get(key)
    if (!entry || !isFrom(entry, source)) return 'other'
    return (await isUnchanged(entry, path)) ? 'older' : 'changed'
  }
  return undefined
}

/** Put `folder`'s files at `target` in one step; what was there goes. */
async function putFiles(
  repository: FetchedRepository,
  folder: string,
  target: string,
): Promise<void> {
  const from = await repository.checkout(folder)
  const id = randomBytes(6).toString('hex')
  const staged = join(dirname(target), `.podium-${id}`)
  const old = `${staged}-old`
  try {
    for (const file of repository.files(folder)) {
      const to = join(staged, ...file.path.split('/'))
      await mkdir(dirname(to), { recursive: true })
      await copyFile(join(from, ...file.path.split('/')), to)
    }
    const before = await present(target)
    if (before) await rename(target, old)
    try {
      await rename(staged, target)
    } catch (error) {
      if (before) await rename(old, target)
      throw error
    }
  } finally {
    await rm(staged, { recursive: true, force: true })
    await rm(old, { recursive: true, force: true })
  }
}

/** Let the agents that do not read `place.base` find the skill; what stood in the way. */
async function linkAgents(
  place: SkillPlace,
  key: string,
  before: LockEntry | undefined,
  replace: boolean,
): Promise<string[]> {
  const target = join(place.base, key)
  const notes: string[] = []
  for (const { dir, agent } of place.links) {
    await mkdir(dir, { recursive: true })
    // The whole folder may be a link to the other one.
    if ((await real(dir)) === (await real(place.base))) continue
    const path = join(dir, key)
    const there = await present(path)
    if (there) {
      if ((await real(path)) === (await real(target))) continue
      const ours =
        replace ||
        (there.isSymbolicLink() && !(await isDir(path))) ||
        (there.isDirectory() && before !== undefined && (await isUnchanged(before, path)))
      if (!ours) {
        notes.push(`${agent} has its own skill named ${key} in ${dir}, and keeps using it.`)
        continue
      }
      if (there.isSymbolicLink()) await unlink(path)
      else await rm(path, { recursive: true, force: true })
    }
    try {
      if (process.platform === 'win32') await symlink(await real(target), path, 'junction')
      else await symlink(relative(await real(dir), await real(target)), path)
    } catch {
      // A disk without links gets a second copy.
      await cp(target, path, { recursive: true })
    }
  }
  return notes
}

export interface SkillCommandDeps {
  readonly account: () => Promise<ManagementAccount | undefined>
  /** The addresses git may use; tests add `file`. */
  readonly protocols?: string
}

const failed = (reason: string, result: SkillCommandResult = {}): CommandRunOutcome => ({
  state: 'failed',
  reason,
  result,
})
const words = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).slice(0, 2000)

/** The account and place of a body, or how the command ends without them. */
async function placeOf(
  deps: SkillCommandDeps,
  projectPath: string | undefined,
): Promise<SkillPlace | CommandRunOutcome> {
  const account = await deps.account()
  if (!account) return failed('no-home')
  if (projectPath !== undefined && !(await isDir(projectPath))) return failed('project-missing')
  return await skillPlace(account, projectPath)
}

export const skillAddCommand = (
  deps: SkillCommandDeps,
): CommandKindDefinition<SkillAddCommandBody> => ({
  schema: SkillAddCommandBody,
  onRestart: 'repeat',
  run: async (body, ctx) => {
    const source = skillRepository(body.source)
    if (!source) return failed('not-found')
    const place = await placeOf(deps, body.projectPath)
    if ('state' in place) return place
    const added: string[] = []
    const kept: string[] = []
    const notes: string[] = []
    ctx.progress('downloading')
    try {
      await withRepository(
        source,
        {
          signal: ctx.signal,
          commit: body.commit,
          ...(deps.protocols ? { protocols: deps.protocols } : {}),
        },
        async (repository) => {
          const wanted = new Set(body.folders)
          const skills = await repository.skills(repository.folders.filter((f) => wanted.has(f)))
          if (skills.length < wanted.size)
            throw new RepositoryError('not-found', 'A chosen skill is not in the repository.')
          await mkdir(place.base, { recursive: true })
          const entries = await lockEntries(place.lock, place.project)
          for (const { name, folder } of skills) {
            ctx.signal.throwIfAborted()
            const key = skillFolderName(name) as string
            const trees = treesOf(repository.files(folder))
            const here = await skillHere(place, entries, key, source, trees)
            const replace = body.replace === true
            if ((here === 'other' || here === 'changed') && !replace) {
              kept.push(name)
              continue
            }
            const target = join(place.base, key)
            const there = (await isDir(target)) && trees.includes(await localTreeHash(target))
            if (!there) await putFiles(repository, folder, target)
            ctx.progress('writing')
            notes.push(...(await linkAgents(place, key, entries.get(key), replace)))
            const entry = lockEntry(
              source,
              {
                folder,
                commit: repository.commit,
                treeId: await repository.treeId(folder),
                hash: await skillsHash(target),
              },
              place.project,
            )
            const known = await updateLock(place.lock, place.project, (all) => {
              const now = new Date().toISOString()
              const same = Object.keys(all).find((other) => skillFolderName(other) === key)
              const before = same === undefined ? undefined : all[same]
              if (same !== undefined) delete all[same]
              all[name] = place.project
                ? entry
                : { ...entry, installedAt: before?.installedAt ?? now, updatedAt: now }
            })
            if (!known)
              notes.push(
                `Podium does not know the format of ${place.lock}, so it did not note there where ${name} is from. Remove or update that skill by hand.`,
              )
            added.push(name)
          }
        },
      )
    } catch (error) {
      if (ctx.signal.aborted) return { state: 'cancelled' }
      const reason = error instanceof RepositoryError ? error.reason : 'write'
      return failed(reason, { added, kept, notes: notes.slice(0, 20), error: words(error) })
    }
    return {
      state: 'succeeded',
      result: {
        added,
        ...(kept.length ? { kept } : {}),
        ...(notes.length ? { notes: notes.map((note) => note.slice(0, 500)).slice(0, 20) } : {}),
      } satisfies SkillCommandResult,
    }
  },
})

export const skillRemoveCommand = (
  deps: SkillCommandDeps,
): CommandKindDefinition<SkillRemoveCommandBody> => ({
  schema: SkillRemoveCommandBody,
  onRestart: 'repeat',
  run: async (body, ctx) => {
    const place = await placeOf(deps, body.projectPath)
    if ('state' in place) return place
    const key = skillFolderName(body.name)
    const entry = key && (await lockEntries(place.lock, place.project)).get(key)
    if (!key || !entry) {
      // Run again after a restart, the last step may already be done.
      return ctx.repeated ? { state: 'succeeded', result: {} } : failed('not-added')
    }
    const target = join(place.base, key)
    const copy = await real(target)
    const links: string[] = []
    const folders: string[] = []
    const notes: string[] = []
    try {
      for (const dir of [place.base, ...place.links.map((link) => link.dir)]) {
        const path = join(dir, key)
        const there = await present(path)
        if (!there) continue
        if (there.isSymbolicLink()) {
          if (path === target || (await real(path)) === copy || !(await isDir(path)))
            links.push(path)
          else notes.push(`${path} links to another folder and was kept.`)
        } else if (body.evenIfChanged || (await isUnchanged(entry, path))) folders.push(path)
        else return failed('changed')
      }
      for (const path of links) await rm(path, { force: true })
      for (const path of folders) await rm(path, { recursive: true, force: true })
      await updateLock(place.lock, place.project, (all) => {
        for (const name of Object.keys(all)) if (skillFolderName(name) === key) delete all[name]
      })
    } catch (error) {
      return failed('write', { error: words(error) })
    }
    return { state: 'succeeded', result: notes.length ? { notes } : {} }
  },
})

/** Registered on this daemon's kinds: they need the account its agents run as. */
export function registerSkillCommands(kinds: CommandKinds, deps: SkillCommandDeps): void {
  kinds.register('skill.add', skillAddCommand(deps))
  kinds.register('skill.remove', skillRemoveCommand(deps))
}
