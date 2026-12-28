import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase } from '@podium/runtime/sqlite'
import type { HarnessEnvironment } from '../../manifest.js'
import { opencodeDataRoot, opencodeDbPath } from './paths.js'

export type OpencodeLogin = {
  state: 'in' | 'out' | 'unknown'
  account?: string
}

/**
 * WHERE OPENCODE 1.x KEEPS THE CREDENTIAL under a given home.
 *
 * Exported because {@link detectOpencodeLogin} is no longer the only thing that
 * needs it: a lane running the daemon against an ISOLATED home has to WRITE the
 * file this module READS, and a hand-copied path in a test helper is a path
 * that can drift from this one (POD-2772). Ask for it instead.
 *
 * OpenCode 2 keeps it in its database instead ({@link providersInDatabase}).
 */
export function opencodeAuthPath(homeDir: string, env: HarnessEnvironment = {}): string {
  return join(opencodeDataRoot(homeDir, env), 'auth.json')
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
 *
 * Once OpenCode 2 has run here its database is the login, and `auth.json` is
 * the leftover it imported: a sign-in adds nothing to that file and a sign-out
 * leaves it behind, so the file is read only without such a database.
 */
export function detectOpencodeLogin(homeDir: string, env: HarnessEnvironment = {}): OpencodeLogin {
  let providers: string[]
  try {
    providers =
      providersInDatabase(opencodeDbPath(homeDir, env)) ??
      providersInFile(opencodeAuthPath(homeDir, env))
  } catch {
    return { state: 'unknown' }
  }
  if (providers.length === 0) return { state: 'out' }
  return {
    state: 'in',
    account: `OpenCode · ${[...new Set(providers)].sort().join(', ')}`,
  }
}

function providersInFile(path: string): string[] {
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
 * The providers signed in to in an OpenCode 2 database, or undefined when the
 * file is not one. 1.x has a `credential` table too and leaves it empty
 * (measured, 1.19.6), so `session_v2`, which only 2.x makes, tells them apart.
 *
 * A server that is exiting holds the file locked for a moment (measured,
 * 2.6.7), so the read waits for it. One that still fails throws, which the caller
 * reports as unknown: "signed out" would be a guess.
 */
function providersInDatabase(path: string): string[] | undefined {
  if (!existsSync(path)) return undefined
  const db = openDatabase(path, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout = 500')
    const two = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'session_v2'").all()
    if (two.length === 0) return undefined
    const rows = db.prepare('SELECT integration_id AS provider, value FROM credential').all() as {
      provider: string | null
      value: string
    }[]
    return rows.flatMap(({ provider, value }) =>
      provider && isStoredCredential(value) ? [provider] : [],
    )
  } finally {
    db.close()
  }
}

/** One stored value: a key, OAuth tokens, or `external` (a login another tool
 *  holds). OpenCode blanks the tokens when the provider refuses a refresh. */
function isStoredCredential(raw: string): boolean {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return false
  }
  if (!isRecord(value)) return false
  if (value.type === 'external') return true
  return [value.key, value.access, value.refresh].some(
    (secret) => typeof secret === 'string' && secret.trim().length > 0,
  )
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
