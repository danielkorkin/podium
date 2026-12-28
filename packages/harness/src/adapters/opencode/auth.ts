import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase } from '@podium/runtime/sqlite'
import type { HarnessEnvironment } from '../../manifest.js'
import { opencodeDbPath } from './paths.js'

export type OpencodeLogin = {
  state: 'in' | 'out' | 'unknown'
  account?: string
}

/**
 * WHERE OPENCODE 1 KEEPS THE CREDENTIAL under a given home. OpenCode 2 keeps it
 * in `opencode.db` instead and imports this file when it finds one.
 *
 * Exported because {@link detectOpencodeLogin} is no longer the only thing that
 * needs it: a lane running the daemon against an ISOLATED home has to WRITE the
 * file this module READS, and a hand-copied path in a test helper is a path
 * that can drift from this one (POD-2772). Ask for it instead.
 */
export function opencodeAuthPath(homeDir: string, env: HarnessEnvironment = {}): string {
  const dataHome = env.XDG_DATA_HOME?.trim() || join(homeDir, '.local', 'share')
  return join(dataHome, 'opencode', 'auth.json')
}

/**
 * OpenCode keeps provider credentials in its data root rather than a
 * provider-specific home directory: OpenCode 2 in the `credential` table of
 * `opencode.db` (measured on 2.6.7), OpenCode 1 in `auth.json`. Either one is a
 * login. Only provider names are returned to the inventory; credential values
 * never leave this module.
 *
 * `unknown` means the database is there but could not be read, so neither
 * answer would be true.
 *
 * `out` MEANS "NO USABLE CREDENTIAL UNDER THIS HOME" — not "the user pressed
 * log out". A home that has never been logged in to, a home whose auth.json was
 * deleted, and a genuinely logged-out one are the same fact here on purpose:
 * they need the same remedy, and nothing downstream could act on the
 * difference. Callers that hand this function an EMPTY home (a hermetic test
 * home, a freshly provisioned instance home) are therefore told the truth, and
 * a server-family session started under that home really would have no
 * credential to answer with. [POD-2772]
 *
 * `env` is the account env: its `XDG_DATA_HOME` moves the data folder, as it
 * moves OpenCode's own, so a read for the Podium home (managed installs §4.7)
 * answers for the login there and never for the person's.
 */
export function detectOpencodeLogin(homeDir: string, env: HarnessEnvironment = {}): OpencodeLogin {
  const stored = databaseProviders(opencodeDbPath(homeDir, env))
  const providers = [
    ...new Set([...(stored ?? []), ...fileProviders(opencodeAuthPath(homeDir, env))]),
  ].sort()
  if (providers.length > 0) return { state: 'in', account: `OpenCode · ${providers.join(', ')}` }
  return { state: stored === undefined ? 'unknown' : 'out' }
}

/** The providers OpenCode 1's `auth.json` holds a credential for. */
function fileProviders(path: string): string[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (!isRecord(parsed)) return []
    return Object.entries(parsed)
      .filter(([, value]) => hasCredential(value))
      .map(([provider]) => provider)
  } catch {
    return []
  }
}

/**
 * The providers OpenCode 2's database holds a credential for; none when there is
 * no database or it has no such table (OpenCode 1). `undefined`: unreadable.
 */
function databaseProviders(path: string): string[] | undefined {
  if (!existsSync(path)) return []
  try {
    const db = openDatabase(path, { readOnly: true })
    try {
      const table = db
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'credential'")
        .get()
      if (!table) return []
      const rows = db.prepare('SELECT integration_id AS provider, value FROM credential').all() as {
        provider: string | null
        value: string
      }[]
      return rows.flatMap(({ provider, value }) =>
        provider && hasCredential(parseJson(value)) ? [provider] : [],
      )
    } finally {
      db.close()
    }
  } catch {
    return undefined
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function hasCredential(value: unknown): boolean {
  if (!isRecord(value)) return false
  return Object.entries(value).some(
    ([key, field]) =>
      key !== 'type' && key !== 'methodID' && typeof field === 'string' && field.trim().length > 0,
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
