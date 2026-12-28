/**
 * THE SKILLS INSTALLED ON THIS MACHINE (`skills.list`): the folders each
 * harness reads them from, its plugins' included, as its adapter declares them
 * (`HarnessSkills`), and what its program names itself, for the Skills page. Read only: Podium
 * switches a skill off per launch and never touches its folder.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, open, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import {
  AGENT_MANIFESTS,
  HARNESS_KINDS,
  type HarnessCommand,
  type HarnessContext,
  type HarnessRoots,
  type HarnessSkills,
  harnessCommand,
  harnessInstallationFor,
  noAgentTerms,
  type ReportedSkill,
  type SkillFolder,
  type SkillReport,
} from '@podium/harness'
import { SkillName } from '@podium/model'
import { MACHINE_QUERY_KINDS, type QueryAnswer, SKILLS_LIST_MAX } from '@podium/protocol'
import {
  type ManagementAccount,
  managementAccountFor,
  ownLoginContextFor,
} from '../harness-management'
import { QueryFailure, type QueryRunContext, registerQueryKind } from '../machine-queries/kinds'
import { skillPlace } from './add'
import { skillFrontmatter } from './frontmatter'
import { addedFrom, lockEntries } from './lock'

type SkillsAnswer = QueryAnswer<typeof MACHINE_QUERY_KINDS.skillsList>
type ListedSkill = SkillsAnswer['skills'][number]
/** A skill as found, with what only the chat box's `/` menu asks (`session-commands.ts`). */
export interface FoundSkill extends ListedSkill {
  argumentHint?: string
  /** Its author says it is for the agent only (`user-invocable: false`). */
  agentOnly?: true
}

/** Enough for any frontmatter; the instructions below it are not read. */
const HEAD_BYTES = 16 * 1024
const DESCRIPTION_MAX = 400
/** How far a harness that looks in subfolders is followed: as deep as OpenCode goes. */
const NESTED_DEPTH = 6
/** Folders opened in one skill folder's tree, so a stray link cannot run away. */
const FOLDERS_MAX = 4_000

/** One harness's folders, resolved for this machine. */
export interface SkillSource {
  readonly harness: string
  readonly skills: Pick<HarnessSkills, 'namedBy' | 'nested'>
  /** Where the same name is in several, the first one's text is shown. */
  readonly folders: readonly SkillFolder[]
  /** Skills in no folder, as the program itself names them (`HarnessSkills.report`). */
  readonly reported?: readonly ReportedSkill[]
  /** The names the harness's own config has off (`HarnessSkills.switchedOff`). */
  readonly switchedOff?: readonly string[]
}

interface SkillFile {
  /** What its folder, or its command file's path, calls it. */
  readonly folder: string
  readonly path: string
  readonly name: string | undefined
  readonly description: string
  readonly argumentHint: string | undefined
  readonly agentOnly: boolean
  /** How far below the folder it is; 0: the folder itself. */
  readonly depth: number
}

async function readHead(path: string): Promise<string | undefined> {
  try {
    const file = await open(path, 'r')
    try {
      const { bytesRead, buffer } = await file.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0)
      return buffer.toString('utf8', 0, bytesRead)
    } finally {
      await file.close()
    }
  } catch {
    return undefined
  }
}

/** The names in a folder, in order. A linked folder is a skill too, so nothing is
 *  filtered by its entry type. */
async function namesIn(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((name) => !name.startsWith('.')).sort()
  } catch {
    return []
  }
}

async function skillAt(
  path: string,
  folder: string,
  depth: number,
): Promise<SkillFile | undefined> {
  const text = await readHead(path)
  if (text === undefined) return undefined
  const front = skillFrontmatter(text)
  const { name, description = '' } = front
  const agentOnly = front['user-invocable']?.toLowerCase() === 'false'
  return {
    folder,
    path,
    name,
    description,
    argumentHint: front['argument-hint'],
    agentOnly,
    depth,
  }
}

/** Every skill in one folder, at most {@link NESTED_DEPTH} deep, in name order. */
async function skillsIn(root: string, signal: AbortSignal): Promise<SkillFile[]> {
  const found: SkillFile[] = []
  let opened = 0
  const walk = async (dir: string, depth: number): Promise<void> => {
    signal.throwIfAborted()
    for (const folder of await namesIn(dir)) {
      opened += 1
      if (opened > FOLDERS_MAX) return
      const skill = await skillAt(join(dir, folder, 'SKILL.md'), folder, depth)
      if (skill) found.push(skill)
      else if (depth < NESTED_DEPTH) await walk(join(dir, folder), depth + 1)
    }
  }
  await walk(root, 1)
  return found
}

/** Every command file in one folder: `deploy.md` is `deploy`, `db/reset.md` is `db:reset`. */
async function commandsIn(
  root: string,
  subfolders: boolean,
  signal: AbortSignal,
): Promise<SkillFile[]> {
  const found: SkillFile[] = []
  let opened = 0
  const add = async (path: string, name: string): Promise<void> => {
    const command = await skillAt(path, name, 1)
    if (command) found.push(command)
  }
  const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
    signal.throwIfAborted()
    for (const entry of await namesIn(dir)) {
      opened += 1
      if (opened > FOLDERS_MAX) return
      const path = join(dir, entry)
      if (entry.endsWith('.md')) await add(path, `${prefix}${entry.slice(0, -3)}`)
      else if (subfolders && depth < NESTED_DEPTH && !entry.includes('.'))
        await walk(path, `${prefix}${entry}:`, depth + 1)
    }
  }
  // A plugin may name one command file instead of a folder of them.
  if (root.endsWith('.md')) await add(root, basename(root, '.md'))
  else await walk(root, '', 1)
  return found
}

async function skillsOf(folder: SkillFolder, signal: AbortSignal): Promise<SkillFile[]> {
  if (folder.holds === 'commands' || folder.holds === 'files')
    return commandsIn(folder.dir, folder.holds === 'commands', signal)
  const itself = async (): Promise<SkillFile | undefined> =>
    skillAt(join(folder.dir, 'SKILL.md'), basename(folder.dir), 0)
  // A plugin's folder may itself be a skill, and is then nothing else.
  if (folder.source === 'plugin') {
    const skill = await itself()
    if (skill) return [skill]
  }
  if (folder.holds === 'one') return []
  const inside = await skillsIn(folder.dir, signal)
  // So may one that a config names; a stray file beside other skills hides none of them.
  const skill = folder.source === 'folder' ? await itself() : undefined
  return skill ? [skill, ...inside] : inside
}

/** What a harness calls a skill, without its folder's prefix. */
function nameOf(file: SkillFile, folder: SkillFolder, namedBy: HarnessSkills['namedBy']): string {
  if (folder.holds === 'commands') return file.folder
  // A loose skill has a name of its own; a command is called after its file.
  if (folder.holds === 'files')
    return folder.source === 'folder' ? (file.name ?? file.folder) : file.folder
  // A folder that is itself a skill has a made-up name (a plugin's version, say).
  if (namedBy === 'folder' && file.depth > 0) return file.folder
  return file.name ?? file.folder
}

/** The skills of these harnesses, one entry per name, scope and origin, with who reads it. */
export async function collectSkills(
  sources: readonly SkillSource[],
  signal: AbortSignal,
): Promise<{ skills: FoundSkill[]; truncated?: true }> {
  // Several harnesses read the same folder; each is walked once.
  const walks = new Map<string, Promise<SkillFile[]>>()
  const inFolder = (folder: SkillFolder) => {
    const key = `${folder.holds ?? 'skills'}\0${folder.dir}`
    const walk = walks.get(key) ?? skillsOf(folder, signal)
    walks.set(key, walk)
    return walk
  }
  const entries = new Map<string, FoundSkill>()
  let truncated = false
  for (const { harness, skills, folders, reported = [], switchedOff = [] } of sources) {
    const off = new Set(switchedOff)
    const add = (skill: Omit<FoundSkill, 'agents' | 'offIn'>): void => {
      // A name no rule can hold could not be switched, so it is not offered.
      if (!SkillName.safeParse(skill.name).success) return
      const key = [skill.scope, skill.source, skill.plugin ?? '', skill.name].join('\0')
      let entry = entries.get(key)
      if (!entry) {
        if (entries.size >= SKILLS_LIST_MAX) {
          truncated = true
          return
        }
        entry = {
          ...skill,
          description:
            skill.description.length > DESCRIPTION_MAX
              ? `${skill.description.slice(0, DESCRIPTION_MAX - 1)}…`
              : skill.description,
          path: skill.path.slice(0, 4096),
          agents: [],
        }
        entries.set(key, entry)
      }
      if (!entry.agents.includes(harness)) entry.agents.push(harness)
      if (off.has(skill.name) && !entry.offIn?.includes(harness))
        entry.offIn = [...(entry.offIn ?? []), harness]
    }
    const paths = new Set<string>()
    for (const folder of folders) {
      const { scope, source, plugin } = folder
      for (const file of await inFolder(folder)) {
        if (file.depth > 1 && !skills.nested) continue
        // Where the folder is the name, one that holds the others has none.
        if (file.depth === 0 && source === 'folder' && skills.namedBy === 'folder') continue
        if (folder.except?.includes(file.folder)) continue
        if (folder.only && !folder.only.includes(file.folder)) continue
        paths.add(file.path)
        add({
          name: `${folder.prefix ?? ''}${nameOf(file, folder, skills.namedBy)}`,
          scope,
          source,
          ...(plugin ? { plugin: plugin.slice(0, 128) } : {}),
          ...(folder.within ? { within: folder.within } : {}),
          description: file.description,
          path: file.path,
          ...(file.argumentHint ? { argumentHint: file.argumentHint } : {}),
          ...(file.agentOnly ? { agentOnly: true } : {}),
        })
      }
    }
    // The program also names the ones found above.
    for (const skill of reported) if (!paths.has(skill.path)) add({ ...skill, scope: 'global' })
  }
  const skills = [...entries.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.scope.localeCompare(b.scope),
  )
  return { skills, ...(truncated ? { truncated } : {}) }
}

/** Every folder a harness reads: the project's, the person's own, then the rest. */
export async function skillFolders(
  skills: HarnessSkills,
  home: string,
  roots: HarnessRoots,
  projectPath: string | undefined,
): Promise<SkillFolder[]> {
  const own = (dir: string, scope: SkillFolder['scope']): SkillFolder => ({
    dir,
    scope,
    source: 'folder',
  })
  return [
    ...(projectPath
      ? skills.projectDirs.map((dir) => own(join(projectPath, ...dir.split('/')), 'project'))
      : []),
    ...skills.globalDirs(home, roots).map((dir) => own(dir, 'global')),
    ...((await skills.moreFolders?.({ home, roots, ...(projectPath ? { projectPath } : {}) })) ??
      []),
  ]
}

const execFileAsync = promisify(execFile)

/**
 * The skill folders below the project's top, such as `apps/web/.claude/skills`: an agent reads
 * them in a session started in or below that folder. Git finds them, so ignored folders,
 * `node_modules` and other worktrees inside the checkout are passed over. Without git: none.
 */
export async function projectSubfolders(
  projectPath: string,
  dirs: readonly string[],
  signal: AbortSignal,
): Promise<{ dir: string; under: string; within: string }[]> {
  let listed: string
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['ls-files', '-z', '-co', '--exclude-standard', '--', ':(glob)**/SKILL.md'],
      { cwd: projectPath, signal, timeout: 5_000, maxBuffer: 8 * 1024 * 1024 },
    )
    listed = stdout
  } catch {
    signal.throwIfAborted()
    return []
  }
  const found = new Map<string, { dir: string; under: string }>()
  for (const file of listed.split('\0')) {
    for (const dir of dirs) {
      const at = file.indexOf(`/${dir}/`)
      if (at > 0)
        found.set(file.slice(0, at + dir.length + 1), { dir: file.slice(0, at), under: dir })
    }
  }
  return [...found].slice(0, 500).map(([path, { dir, under }]) => ({
    dir: join(projectPath, ...path.split('/')),
    under,
    within: dir,
  }))
}

/** Those of {@link projectSubfolders} that one harness reads. */
export const subfoldersFor = (
  skills: HarnessSkills,
  below: Awaited<ReturnType<typeof projectSubfolders>>,
): SkillFolder[] =>
  below
    .filter(({ under }) => skills.projectDirs.includes(under))
    .map(({ dir, within }) => ({ dir, scope: 'project', source: 'folder', within }))

/** Answers that change only with the program, by executable and version. */
const reports = new Map<string, Promise<ProgramReport>>()

/** What a program says of itself: skills in no folder, and its own commands. */
export interface ProgramReport {
  readonly skills: readonly ReportedSkill[]
  readonly commands: readonly HarnessCommand[]
}
const NOTHING_REPORTED: ProgramReport = { skills: [], commands: [] }

/** Ask one installed program for its skills, in an empty folder that goes afterwards. */
async function askProgram(report: SkillReport, context: HarnessContext): Promise<ProgramReport> {
  const dir = await mkdtemp(join(tmpdir(), 'podium-skills-'))
  try {
    const answered = await report.ask?.(context, dir)
    if (answered) return { skills: answered, commands: [] }
    const command = harnessCommand(
      context,
      { args: [...report.args], env: report.env(dir) },
      noAgentTerms('lists skills without a prompt or a login'),
    )
    const asked = execFileAsync(command.cmd, command.args, {
      cwd: dir,
      env: { ...context.env, ...command.env },
      timeout: report.timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
    })
    // A program that ends before it reads closes the pipe; its answer still counts.
    asked.child.stdin?.once('error', () => undefined)
    asked.child.stdin?.end(report.stdin)
    const { stdout } = await asked
    return { skills: report.parse(stdout), commands: report.commands?.(stdout) ?? [] }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** What a failed or slow program could not say is left out: the folders still show the rest. */
export async function programReport(
  skills: HarnessSkills,
  context: HarnessContext | undefined,
): Promise<ProgramReport> {
  const { report } = skills
  if (!report || !context) return NOTHING_REPORTED
  const { executable, version } = context.installation
  const key = `${executable}\0${version}`
  const asked = reports.get(key) ?? askProgram(report, context)
  if (report.perVersion) reports.set(key, asked)
  try {
    const found = await asked
    if (found.skills.length === 0) reports.delete(key)
    return found
  } catch {
    reports.delete(key)
    return NOTHING_REPORTED
  }
}

export const reportedSkills = async (
  skills: HarnessSkills,
  context: HarnessContext | undefined,
): Promise<readonly ReportedSkill[]> => (await programReport(skills, context)).skills

async function listSkills(
  projectPath: string | undefined,
  ctx: QueryRunContext,
): Promise<SkillsAnswer> {
  const account = await ctx.managementAccount?.()
  if (!account) throw new QueryFailure('This machine has no home folder to look for skills in.')
  const agents: SkillsAnswer['agents'] = []
  const { snapshot } = account
  const everyProjectDir = [
    ...new Set(HARNESS_KINDS.flatMap((kind) => AGENT_MANIFESTS[kind].skills.projectDirs)),
  ]
  const below = projectPath ? await projectSubfolders(projectPath, everyProjectDir, ctx.signal) : []
  const sources = await Promise.all(
    HARNESS_KINDS.map(async (harness): Promise<SkillSource> => {
      const { skills } = AGENT_MANIFESTS[harness]
      const { home, roots } = managementAccountFor(account, harness)
      const place = { home, roots, ...(projectPath ? { projectPath } : {}) }
      const [folders, reported, switchedOff] = await Promise.all([
        skillFolders(skills, home, roots, projectPath),
        reportedSkills(skills, ownLoginContextFor(account, harness)),
        skills.switchedOff?.(place) ?? [],
      ])
      const deeper = subfoldersFor(skills, below)
      return { harness, skills, folders: [...folders, ...deeper], reported, switchedOff }
    }),
  )
  for (const harness of HARNESS_KINDS) {
    const { perLaunchSwitch, pluginNamesStay } = AGENT_MANIFESTS[harness].skills
    agents.push({
      harness,
      // Without an inventory nobody knows, so nothing is hidden.
      installed:
        !snapshot ||
        (['person', 'podium'] as const).some(
          (side) => harnessInstallationFor(snapshot, harness, side) !== undefined,
        ),
      switchable: perLaunchSwitch.supported,
      ...(pluginNamesStay ? { pluginNamesStay } : {}),
      ...(perLaunchSwitch.supported ? {} : { reason: perLaunchSwitch.reason }),
    })
  }
  const found = await collectSkills(sources, ctx.signal)
  const listed = found.skills.map(({ argumentHint: _, agentOnly: __, ...skill }) => skill)
  return { agents, ...found, skills: await withOrigins(listed, account, projectPath) }
}

/** Say which skills were added from a repository, by the lock files that name them. */
export async function withOrigins(
  skills: readonly ListedSkill[],
  account: ManagementAccount,
  projectPath: string | undefined,
): Promise<ListedSkill[]> {
  const from = new Map<string, NonNullable<ListedSkill['added']>>()
  for (const path of [undefined, ...(projectPath ? [projectPath] : [])]) {
    const place = await skillPlace(account, path)
    for (const [key, entry] of await lockEntries(place.lock, place.project)) {
      const added = addedFrom(entry)
      if (!added) continue
      for (const dir of [place.base, ...place.links.map((link) => link.dir)])
        from.set(join(dir, key, 'SKILL.md'), added)
    }
  }
  return skills.map((skill) => {
    const added = skill.source === 'folder' ? from.get(skill.path) : undefined
    return added ? { ...skill, added } : skill
  })
}

registerQueryKind(MACHINE_QUERY_KINDS.skillsList, async (request, ctx) =>
  listSkills(request.projectPath, ctx),
)
