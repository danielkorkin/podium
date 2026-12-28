/**
 * WHAT CAN BE TYPED TO ONE SESSION'S AGENT (`session.commands`), for the chat box's `/` menu: the
 * agent program's own commands, and the skills and slash-command files it reads where the session
 * runs. What is switched off is left out, by the same rules as a start (`profile.ts`). Read only.
 */
import { relative, sep } from 'node:path'
import {
  AGENT_MANIFESTS,
  driverIdIsServerFamily,
  HARNESS_KINDS,
  type HarnessCommand,
  type HarnessSkills,
} from '@podium/harness'
import {
  MACHINE_QUERY_KINDS,
  type QueryAnswer,
  type QueryParsedRequest,
  SESSION_COMMANDS_MAX,
  type SessionCommandWire,
} from '@podium/protocol'
import { managementAccountFor, ownLoginContextFor } from '../harness-management'
import { QueryFailure, type QueryRunContext, registerQueryKind } from '../machine-queries/kinds'
import {
  collectSkills,
  type FoundSkill,
  programReport,
  projectSubfolders,
  skillFolders,
  subfoldersFor,
} from './list'
import { checkoutOf, namesOutside } from './profile'

const K = MACHINE_QUERY_KINDS.sessionCommands

/** One agent's findings, before anything is left out. */
export interface TypedSources {
  readonly harness: string
  readonly skills: Pick<HarnessSkills, 'typed' | 'perLaunchSwitch'>
  readonly family: 'terminal' | 'server'
  readonly found: readonly FoundSkill[]
  readonly commands: readonly HarnessCommand[]
  /** The names the person switched off, and with a profile the only ones it keeps. */
  readonly off?: readonly string[] | undefined
  readonly only?: readonly string[] | undefined
  /** The session's folder below its checkout, `''` for the top. */
  readonly below: string
}

/** The rows of the menu, one per name, in name order. */
export function typedCommands(sources: TypedSources): SessionCommandWire[] {
  const { harness, skills, family, found, off, only, below } = sources
  const { typed } = skills
  const here = found.filter(
    ({ within }) => within === undefined || below === within || below.startsWith(`${within}/`),
  )
  const out = new Set(off)
  if (only && skills.perLaunchSwitch.supported)
    for (const name of namesOutside(here, only)) out.add(name)
  for (const skill of here) if (skill.offIn?.includes(harness)) out.add(skill.name)

  const rows = new Map<string, SessionCommandWire>()
  // The project's own skill is the one shown where a personal one has the same name.
  for (const scope of ['project', 'global'] as const) {
    for (const skill of here) {
      if (skill.scope !== scope || rows.has(skill.name)) continue
      if (out.has(skill.name) || skill.agentOnly) continue
      rows.set(skill.name, {
        name: skill.name,
        kind: 'skill',
        description: skill.description,
        text: typed.skill(skill.name, family),
        scope,
        source: skill.source,
        ...(skill.plugin ? { plugin: skill.plugin } : {}),
        ...(skill.argumentHint ? { argumentHint: skill.argumentHint.slice(0, 200) } : {}),
      })
    }
  }
  // A program names its built-in skills among its commands, so one left out above stays out.
  const known = new Set(here.map((skill) => skill.name))
  // Chat cannot show a command's own screen in a terminal session, so those are not offered there.
  const reported =
    family === 'terminal'
      ? sources.commands.filter((command) => typed.withoutScreen?.has(command.name))
      : sources.commands
  for (const command of [...typed.commands(family), ...reported]) {
    if (known.has(command.name) || rows.has(command.name) || out.has(command.name)) continue
    rows.set(command.name, {
      name: command.name,
      kind: 'command',
      description: command.description.slice(0, 400),
      text: `/${command.name}`,
      scope: 'global',
      source: 'builtin',
      ...(command.argumentHint ? { argumentHint: command.argumentHint.slice(0, 200) } : {}),
    })
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** As many rows as the answer holds, and whether anything was left out. */
export function commandsAnswer(
  rows: readonly SessionCommandWire[],
  truncated: boolean | undefined,
): QueryAnswer<typeof K> {
  return {
    commands: rows.slice(0, SESSION_COMMANDS_MAX),
    ...(truncated || rows.length > SESSION_COMMANDS_MAX ? { truncated: true } : {}),
  }
}

async function sessionCommands(
  request: QueryParsedRequest<typeof K>,
  ctx: QueryRunContext,
): Promise<QueryAnswer<typeof K>> {
  const { cwd, agentKind } = request
  const harness = HARNESS_KINDS.find((kind) => kind === agentKind)
  if (!harness || !cwd) return { commands: [] }
  const account = await ctx.managementAccount?.()
  if (!account) throw new QueryFailure('This machine has no home folder to look for skills in.')
  const { skills } = AGENT_MANIFESTS[harness]
  const { home, roots } = managementAccountFor(account, harness)
  const projectPath = await checkoutOf(cwd)
  const [folders, below, reported, switchedOff] = await Promise.all([
    skillFolders(skills, home, roots, projectPath),
    projectSubfolders(projectPath, skills.projectDirs, ctx.signal),
    programReport(skills, ownLoginContextFor(account, harness)),
    skills.switchedOff?.({ home, roots, projectPath }) ?? [],
  ])
  const { skills: found, truncated } = await collectSkills(
    [
      {
        harness,
        skills,
        folders: [...folders, ...subfoldersFor(skills, below)],
        reported: reported.skills,
        switchedOff,
      },
    ],
    ctx.signal,
  )
  // A running session's own binding is the truth; the stored one covers a parked session.
  const driver =
    ctx.agentRuntime?.handleFor(request.sessionId)?.binding.driver ?? request.driverId ?? ''
  return commandsAnswer(
    typedCommands({
      harness,
      skills,
      family: driverIdIsServerFamily(driver) ? 'server' : 'terminal',
      found,
      commands: reported.commands,
      off: request.skillsOff,
      only: request.skillsOnly,
      below: relative(projectPath, cwd).split(sep).join('/'),
    }),
    truncated,
  )
}

registerQueryKind(K, sessionCommands)
