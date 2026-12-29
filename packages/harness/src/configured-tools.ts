/**
 * THE MCP SERVERS AND PLUGINS AN AGENT IS ALREADY SET UP WITH, read from its own config files.
 *
 * Read-only: Podium never edits these. What comes out is a name, a kind and whether the agent
 * itself has it on. An address, a command, a header, a variable or an argument can hold a
 * secret, so none of them leaves this file.
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { HarnessContext } from './harness-context-types.js'
import { type TomlTable, tomlTables } from './toml-tables.js'

export interface ConfiguredTool {
  kind: 'mcp' | 'plugin'
  name: string
  /** `global`: the account's config. `project`: the working folder's. */
  scope: 'global' | 'project'
  transport?: 'http' | 'stdio'
  /** Whether the agent's own config has it on. */
  enabled: boolean
}

/** Where to look: the account (the pinned context) and, for project tools, the folder. */
export interface ConfiguredToolsInput {
  readonly context: Pick<HarnessContext, 'home' | 'env' | 'roots'>
  readonly workdir?: string
  /** The main checkout when `workdir` is a linked worktree. */
  readonly repoRoot?: string
}

export type ReadConfiguredTools = (input: ConfiguredToolsInput) => Promise<ConfiguredTool[]>

type Json = Record<string, unknown>
type Scope = ConfiguredTool['scope']

export const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A file's text, or undefined when there is none. Any other failure is the caller's to report. */
export async function textOf(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined
    throw new Error(`could not read ${path} (${code ?? 'unknown error'})`)
  }
}

/** JSON with comments and trailing commas (OpenCode's `.jsonc`) as plain JSON. */
export function stripJsonc(text: string): string {
  let out = ''
  let inString = false
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i] as string
    if (inString) {
      out += char
      if (char === '\\') out += text[++i] ?? ''
      else if (char === '"') inString = false
    } else if (char === '"') {
      inString = true
      out += char
    } else if (char === '/' && text[i + 1] === '/') {
      while (i + 1 < text.length && text[i + 1] !== '\n') i += 1
    } else if (char === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? text.length : end + 1
    } else if (char === '}' || char === ']') {
      out = `${out.replace(/,\s*$/, '')}${char}`
    } else {
      out += char
    }
  }
  return out
}

/** A JSON object file; undefined when absent. The error names the file, never its contents. */
export async function jsonFile(path: string): Promise<Json | undefined> {
  const text = await textOf(path)
  if (text === undefined || text.trim() === '') return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(path.endsWith('.jsonc') ? stripJsonc(text) : text)
  } catch {
    try {
      parsed = JSON.parse(stripJsonc(text))
    } catch {
      throw new Error(`${path} is not valid JSON`)
    }
  }
  return isObject(parsed) ? parsed : undefined
}

export async function tomlFile(path: string): Promise<TomlTable[]> {
  const text = await textOf(path)
  return text === undefined ? [] : tomlTables(text)
}

export async function folderNames(path: string): Promise<string[]> {
  try {
    const entries = await readdir(path, { withFileTypes: true })
    return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name)
  } catch {
    return []
  }
}

/** The servers of an `mcpServers`-shaped object, as Claude, Cursor, Antigravity and Pi write it. */
export function mcpObjectTools(
  servers: unknown,
  scope: Scope,
  isOff: (name: string, server: Json) => boolean = (_name, server) =>
    server.disabled === true || server.enabled === false,
): ConfiguredTool[] {
  if (!isObject(servers)) return []
  return Object.entries(servers).flatMap(([name, value]) => {
    if (!isObject(value)) return []
    const http = [value.url, value.serverUrl, value.httpUrl].some((v) => typeof v === 'string')
    const stdio = typeof value.command === 'string' || Array.isArray(value.command)
    return [
      {
        kind: 'mcp' as const,
        name,
        scope,
        ...(http ? { transport: 'http' as const } : stdio ? { transport: 'stdio' as const } : {}),
        enabled: !isOff(name, value),
      },
    ]
  })
}

/** The `[<table>.<name>]` servers of a TOML config, as Codex and Grok write them. */
export function mcpTomlTools(tables: readonly TomlTable[], scope: Scope): ConfiguredTool[] {
  return tables.flatMap(({ path, values }) => {
    const name = path[1]
    if (path.length !== 2 || path[0] !== 'mcp_servers' || name === undefined) return []
    return [
      {
        kind: 'mcp' as const,
        name,
        scope,
        ...(values.url !== undefined
          ? { transport: 'http' as const }
          : values.command !== undefined
            ? { transport: 'stdio' as const }
            : {}),
        enabled: values.enabled !== false,
      },
    ]
  })
}

/** The folders whose project config applies: the working folder, then its main checkout. */
export function projectFolders(input: ConfiguredToolsInput): string[] {
  return [...new Set([input.workdir, input.repoRoot].filter((p): p is string => !!p))]
}

/** One tool per kind and name: the first wins, so list the winning source first. */
export function uniqueTools(tools: readonly ConfiguredTool[]): ConfiguredTool[] {
  const seen = new Map<string, ConfiguredTool>()
  for (const tool of tools) {
    const key = `${tool.kind}:${tool.name}`
    if (!seen.has(key)) seen.set(key, tool)
  }
  return [...seen.values()].sort((a, b) =>
    a.kind === b.kind ? (a.name < b.name ? -1 : 1) : a.kind < b.kind ? -1 : 1,
  )
}

/** A reader for an agent that keeps one `mcpServers` JSON file per account and per project. */
export function mcpJsonReader(
  globalFile: (input: ConfiguredToolsInput) => string,
  projectFile: readonly string[],
): ReadConfiguredTools {
  return async (input) => {
    const project: ConfiguredTool[] = []
    for (const folder of projectFolders(input)) {
      const file = await jsonFile(join(folder, ...projectFile))
      project.push(...mcpObjectTools(file?.mcpServers, 'project'))
    }
    const account = await jsonFile(globalFile(input))
    return uniqueTools([...project, ...mcpObjectTools(account?.mcpServers, 'global')])
  }
}

/** Plugins listed as package names (OpenCode's `plugin`, Pi's `packages`): a string, a
 *  `[name, options]` pair or a `{ source }`. An address can hold a sign-in, so only its last
 *  part is kept. */
export function packageTools(list: unknown, scope: Scope): ConfiguredTool[] {
  if (!Array.isArray(list)) return []
  return list.flatMap((item) => {
    const first = Array.isArray(item) ? item[0] : isObject(item) ? item.source : item
    if (typeof first !== 'string' || first === '') return []
    const address = /:\/\/|^[./~]/.test(first)
    const name = address
      ? first
          .replace(/[?#].*$/, '')
          .replace(/\/+$/, '')
          .split('/')
          .pop()
      : first
    return name ? [{ kind: 'plugin' as const, name: name.slice(0, 256), scope, enabled: true }] : []
  })
}
