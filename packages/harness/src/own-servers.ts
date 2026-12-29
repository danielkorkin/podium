/**
 * THE COMMAND SERVERS OF THE PERSON'S OWN CONFIG THAT ONE SESSION CAN START ON FIRST USE.
 *
 * A session gets a second definition of the server under the same name, with `podium-host mcp`
 * in front of the same command. Claude Code and Codex then run only that one, and the names of
 * its tools stay the same (measured, 2.1.358 and 0.156.1). The original is NOT switched off: a
 * switch works by name and would stop both. The config file is never edited.
 *
 * Left alone: web servers, servers that are off, plugins, and any name a project's config also
 * has. The project's definition would lose to this one, and with it the question whether to
 * trust it. All of them are left alone where an organization's policy goes by a server's command:
 * the policy would judge the stand-in's.
 *
 * Unlike `configured-tools.ts` this returns whole commands and variables, which can hold a
 * secret. They go into the launch and nowhere else.
 */
import { readdir } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { type ConfiguredToolsInput, textOf } from './configured-tools.js'

export interface OwnCommandServer {
  readonly name: string
  readonly command: string
  readonly args: readonly string[]
  /** What the second definition has to repeat. Absent for an agent that merges it into the first. */
  readonly env?: Readonly<Record<string, string>>
  /** The definition's other fields, to repeat as they are. */
  readonly fields?: Readonly<Record<string, unknown>>
  /** All of the definition as text: another text may mean other tools. */
  readonly identity: string
}

export type ReadOwnCommandServers = (input: ConfiguredToolsInput) => Promise<OwnCommandServer[]>

/** Where an organization's policy can be on this machine. */
export interface PolicyPlaces {
  /** The system folder of the agent's policy files. */
  readonly system: string
  /** The folder of the configuration profiles a device manager installs (macOS). */
  readonly profiles: string
}

export function policyPlaces(system: { darwin: string; other: string }): PolicyPlaces {
  return {
    system: process.platform === 'darwin' ? system.darwin : system.other,
    profiles: '/Library/Managed Preferences',
  }
}

/** Whether a device manager set this agent up. Its profile is binary, so it is not read. */
export async function hasDeviceProfile(places: PolicyPlaces, file: string): Promise<boolean> {
  const folders = [places.profiles, join(places.profiles, userInfo().username)]
  return (await Promise.all(folders.map((folder) => exists(join(folder, file))))).includes(true)
}

/** Throws when the file is there and cannot be read: the caller then leaves every server alone. */
export const exists = async (path: string): Promise<boolean> => (await textOf(path)) !== undefined

export async function anyFileSays(paths: readonly string[], word: string): Promise<boolean> {
  const texts = await Promise.all(paths.map(textOf))
  return texts.some((text) => text?.includes(word))
}

export async function filesIn(folder: string): Promise<string[]> {
  try {
    return (await readdir(folder)).map((name) => join(folder, name))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return []
    throw error
  }
}
