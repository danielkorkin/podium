/**
 * What the adapters share when they say where a harness's plugins keep their
 * skills (`HarnessSkills.moreFolders`). Reads small config files and folder
 * names; a file that is missing or not what it should be counts as empty.
 */
import { readdir, readFile } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import type { SkillFolder } from './manifest.js'

export async function readText(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return ''
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export async function readJson(path: string): Promise<Record<string, unknown>> {
  try {
    return asRecord(JSON.parse(await readText(path)))
  } catch {
    return {}
  }
}

/** One string or a list of them, as plugin manifests write paths. */
export function strings(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === 'string' && item !== '',
  )
}

/** The names in a folder that do not start with a dot, in order. */
export async function namesIn(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir))
      .filter((name) => !name.startsWith('.'))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  } catch {
    return []
  }
}

/** A manifest's path below its plugin's own folder; undefined when it leaves it. */
function within(root: string, path: string): string | undefined {
  const full = resolve(root, path)
  const below = relative(root, full)
  return below.startsWith('..') || isAbsolute(below) ? undefined : full
}

export interface PluginLocation {
  /** The plugin's own folder. */
  readonly root: string
  readonly scope: SkillFolder['scope']
  /** Its manifest, relative to the folder; the first one that names it counts. */
  readonly manifests: readonly string[]
  /** What it is called when no manifest says; absent: its folder's name. */
  readonly name?: string
  /** The harness calls its skills `<plugin>:<skill>`. */
  readonly prefixed: boolean
  /** The harness also takes its command files as skills, in subfolders too or not. */
  readonly commands?: 'commands' | 'files'
}

/** The folders one plugin keeps its skills in. */
export async function pluginSkillFolders(at: PluginLocation): Promise<SkillFolder[]> {
  let manifest: Record<string, unknown> = {}
  for (const file of at.manifests) {
    manifest = await readJson(join(at.root, file))
    if (Object.keys(manifest).length > 0) break
  }
  const plugin = strings(manifest.name)[0] ?? at.name ?? basename(at.root)
  const folder = (dir: string, holds: SkillFolder['holds']): SkillFolder => ({
    dir,
    scope: at.scope,
    source: 'plugin',
    plugin,
    holds,
    ...(at.prefixed ? { prefix: `${plugin}:` } : {}),
  })
  const inside = (paths: readonly string[]): string[] => [
    ...new Set(paths.flatMap((path) => within(at.root, path) ?? [])),
  ]
  const declared = strings(manifest.skills)
  const present = await namesIn(at.root)
  const folders =
    declared.length === 0 && !present.includes('skills')
      ? // A plugin that is one skill itself.
        [folder(at.root, 'one')]
      : inside(['skills', ...declared]).map((dir) => folder(dir, 'skills'))
  const { commands } = at
  if (commands) {
    const own = strings(manifest.commands)
    folders.push(...inside(own.length > 0 ? own : ['commands']).map((dir) => folder(dir, commands)))
  }
  return folders
}

/**
 * The tables of a TOML file, by header without its quotes, as text. Enough for
 * a switch or a list of strings, so Podium needs no TOML reader for them.
 */
export function tomlTables(text: string): Map<string, string> {
  const tables = new Map<string, string>()
  let current = ''
  for (const line of text.split(/\r?\n/)) {
    const header = /^\s*\[{1,2}([^[\]]+)\]{1,2}\s*(?:#.*)?$/.exec(line)
    if (header) current = (header[1] as string).trim().replaceAll(/["']/g, '')
    else tables.set(current, `${tables.get(current) ?? ''}${line}\n`)
  }
  return tables
}

/** The names a config's `[[skills.config]]` list (Codex) has off: `name` with `enabled = false`. */
export function tomlSkillsOff(text: string): string[] {
  return text
    .split(/^\s*\[/m)
    .filter((part) => /^\[\s*skills\.config\s*\]\]/.test(part))
    .filter((part) => /^\s*enabled\s*=\s*false\b/m.test(part))
    .flatMap((part) => {
      const name = /^\s*name\s*=\s*(?:"([^"]*)"|'([^']*)')/m.exec(part)
      return name?.[1] ?? name?.[2] ?? []
    })
}

/** The strings of a `key = [ … ]` list in one table's text. */
export function tomlStrings(table: string | undefined, key: string): string[] {
  const list = new RegExp(`^\\s*${key}\\s*=\\s*\\[([^\\]]*)\\]`, 'm').exec(table ?? '')?.[1] ?? ''
  const uncommented = list.replaceAll(/^\s*#.*$/gm, '')
  return [...uncommented.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2] ?? '')
}

/** A folder named in a person's config: `~/…`, absolute, or below `base`. */
export function configuredFolder(path: string, home: string, base: string): string {
  return path === '~' || path.startsWith('~/') ? join(home, path.slice(1)) : resolve(base, path)
}
