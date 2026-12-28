/**
 * A PROJECT'S RULES FILES (`project-rules.list`): those at the top of its checkout that some agent
 * program reads, as the adapters declare them (`HarnessProjectRules`), with their text. Read only:
 * whether they agree is judged where a person looks at them
 * (`packages/model/src/settings/project-rules.ts`), and a change is a `file.write` command. Nothing
 * outside the checkout is read, through a link neither.
 */
import { execFile } from 'node:child_process'
import { readdir, realpath } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import {
  AGENT_MANIFESTS,
  HARNESS_KINDS,
  type HarnessProjectRules,
  harnessInstallationFor,
} from '@podium/harness'
import {
  MACHINE_QUERY_KINDS,
  PROJECT_RULES_FILE_MAX_BYTES,
  type ProjectRulesFileWire,
  type QueryAnswer,
} from '@podium/protocol'
import { readFileSandboxed } from '../file-access'
import { QueryFailure, registerQueryKind } from '../machine-queries/kinds'

type RulesAnswer = QueryAnswer<typeof MACHINE_QUERY_KINDS.projectRulesList>

const BELOW_MAX = 50
const execFileAsync = promisify(execFile)

async function git(projectPath: string, args: string[], signal: AbortSignal): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd: projectPath,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      signal,
      timeout: 5_000,
      maxBuffer: 8 * 1024 * 1024,
    })
    return stdout.split('\0').filter(Boolean)
  } catch {
    // Without git the files themselves still tell all but this.
    signal.throwIfAborted()
    return []
  }
}

async function namesIn(dir: string): Promise<string[]> {
  try {
    return await readdir(dir)
  } catch {
    return []
  }
}

/** The names that are there, spelled so: a disk that ignores case has `agents.md` once. */
async function present(projectPath: string, names: readonly string[]): Promise<string[]> {
  const folders = [...new Set(names.map((name) => dirname(name)))]
  const entries = new Map(
    await Promise.all(
      folders.map(
        async (folder) => [folder, new Set(await namesIn(join(projectPath, folder)))] as const,
      ),
    ),
  )
  return names.filter((name) => entries.get(dirname(name))?.has(name.split('/').at(-1) as string))
}

async function readRules(
  projectPath: string,
  name: string,
  signal: AbortSignal,
): Promise<ProjectRulesFileWire> {
  const path = join(projectPath, ...name.split('/'))
  const read = await readFileSandboxed({
    cwd: projectPath,
    repoRoot: projectPath,
    path,
    knownPath: false,
    signal,
  })
  if (!read.ok) return { name, problem: read.tooLarge ? 'too-large' : 'unreadable' }
  const text = read.content ?? ''
  if (Buffer.byteLength(text) > PROJECT_RULES_FILE_MAX_BYTES) return { name, problem: 'too-large' }
  const real = relative(await realpath(projectPath), await realpath(path))
    .split(sep)
    .join('/')
  return {
    name,
    text,
    ...(read.baseHash ? { baseHash: read.baseHash } : {}),
    ...(real === name ? {} : { linkTo: real }),
  }
}

/** What these agent programs find in one checkout. */
export async function readProjectRules(
  projectPath: string,
  rules: readonly HarnessProjectRules[],
  signal: AbortSignal,
): Promise<Pick<RulesAnswer, 'files' | 'folders' | 'below'>> {
  const names = [...new Set(rules.flatMap((rule) => rule.reads.flat()))].sort()
  const here = await present(projectPath, names)
  const [files, changed, listed, folders] = await Promise.all([
    Promise.all(here.map((name) => readRules(projectPath, name, signal))),
    here.length > 0
      ? git(
          projectPath,
          ['status', '--porcelain=v1', '-z', '--no-renames', '-uall', '--', ...here],
          signal,
        )
      : [],
    git(
      projectPath,
      [
        'ls-files',
        '-z',
        '-co',
        '--exclude-standard',
        '--',
        ...new Set(names.map((name) => `:(glob)**/${name.split('/').at(-1)}`)),
      ],
      signal,
    ),
    Promise.all(
      [...new Set(rules.flatMap((rule) => rule.folders))].map(async (path) => ({
        path,
        count: (await namesIn(join(projectPath, path))).filter((name) => /\.mdc?$/.test(name))
          .length,
      })),
    ),
  ])
  // `XY path`, the path from the repository's top.
  const uncommitted = new Set(changed.map((line) => line.slice(3)))
  return {
    files: files.map((file) =>
      uncommitted.has(file.name) ? { ...file, uncommitted: true } : file,
    ),
    folders: folders.filter((folder) => folder.count > 0),
    below: listed.filter((path) => !names.includes(path)).slice(0, BELOW_MAX),
  }
}

registerQueryKind(MACHINE_QUERY_KINDS.projectRulesList, async (request, ctx) => {
  const { projectPath } = request
  if (!projectPath) throw new QueryFailure('This project is not on this machine.')
  const snapshot = (await ctx.managementAccount?.())?.snapshot
  const agents = HARNESS_KINDS.map((harness): RulesAnswer['agents'][number] => {
    const { reads, imports, apart } = AGENT_MANIFESTS[harness].projectRules
    return {
      harness,
      // Without an inventory nobody knows, so nobody is said to miss anything.
      installed:
        !!snapshot &&
        (['person', 'podium'] as const).some(
          (side) => harnessInstallationFor(snapshot, harness, side) !== undefined,
        ),
      reads: reads.map((names) => [...names]),
      imports,
      apart: [...apart],
    }
  })
  const rules = HARNESS_KINDS.map((harness) => AGENT_MANIFESTS[harness].projectRules)
  return { projectPath, agents, ...(await readProjectRules(projectPath, rules, ctx.signal)) }
})
