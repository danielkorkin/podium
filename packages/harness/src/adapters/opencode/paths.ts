import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { type HarnessEnvironment, selectedRoot } from '../../manifest.js'
import { isOpencode2 } from './generation.js'

/**
 * OpenCode's filesystem layout, stated once beside the adapter that owns it
 * (POD-4737 D3) — data root, session stores and binary resolution. Pure path
 * arithmetic plus existence checks; the SQLite readers in `opencode/db.ts`
 * build on these rather than restating them, and so does discovery's
 * default-roots rule.
 */

/**
 * OpenCode's data root: `XDG_DATA_HOME/opencode`, else
 * `<home>/.local/share/opencode` — the manifest's `roots` rule (POD-6534).
 * The selector is read only from the env a caller passes (an account env),
 * never from the daemon's own `process.env`.
 */
export function opencodeDataRoot(homeDir: string, env: HarnessEnvironment = {}): string {
  return join(selectedRoot(env, 'XDG_DATA_HOME', homeDir, join('.local', 'share')), 'opencode')
}

export function opencodeDbPath(homeDir: string, env: HarnessEnvironment = {}): string {
  return join(opencodeDataRoot(homeDir, env), 'opencode.db')
}
/**
 * The OpenCode 1.x store for a fresh interactive Podium session.
 *
 * OpenCode's normal store is keyed by directory, so it cannot be shared by two
 * terminal sessions in one cwd. Keep the Podium id out of the filesystem path
 * itself: session ids are opaque input, while this hash gives every session a
 * stable, collision-resistant file under Podium's own data area.
 */
export function opencodeSessionDbPath(homeDir: string, podiumSessionId: string): string {
  const key = createHash('sha256').update(podiumSessionId).digest('hex')
  return join(homeDir, '.local', 'share', 'podium', 'opencode', `${key}.db`)
}

/**
 * Select the database for one interactive session.
 *
 * Fresh sessions always get their own store. A resumed session whose isolated
 * store already exists uses it; otherwise it is an older session created before
 * isolation existed, so preserve its legacy shared store and rely on its exact
 * native resume id. The latter fallback is safe for reads and lets old sessions
 * continue to launch without silently losing their history.
 *
 * OpenCode 2 keeps the login in its database, so a fresh session there runs on
 * the account's own store and is told apart by the native id Podium gives it
 * ({@link opencodeNewSessionId}). A login is never copied into a store of the
 * session's own: OAuth refresh tokens rotate, so the copies would sign each
 * other out. A store the session already has from 1.x stays its own, because
 * its conversation is there; OpenCode 2 imports `auth.json` as it upgrades it.
 * `version` is the launching install's; readers that do not know it leave it
 * out, and look for a file such a session never makes.
 */
export function opencodeDbPathForSession(input: {
  homeDir: string
  podiumSessionId?: string
  resumeValue?: string
  version?: string
}): string | undefined {
  if (!input.podiumSessionId) return undefined
  const path = opencodeSessionDbPath(input.homeDir, input.podiumSessionId)
  const fresh = !input.resumeValue && !isOpencode2(input.version)
  return fresh || existsSync(path) ? path : undefined
}

/**
 * The native id of a conversation Podium is about to start, where the install
 * takes one: OpenCode 2 creates the session `--session` names, and requires
 * the `ses` prefix.
 */
export function opencodeNewSessionId(version: string): string | undefined {
  return isOpencode2(version) ? `ses_${randomUUID().replaceAll('-', '')}` : undefined
}
