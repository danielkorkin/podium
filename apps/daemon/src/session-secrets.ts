/**
 * A SECRET A PERSON GAVE A SESSION FROM THE CHAT BOX (`session.secret`).
 *
 * Written to an owner-only file in the session's runtime folder, where a shared MCP server's
 * secrets go too: out of the project's checkout, readable by the agent, and removed with the
 * folder when the session's process ends. The hourly sweep removes one older than a day, for a
 * session that outlives its use. No error or log line here may hold the value or the reference.
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { MACHINE_QUERY_KINDS, SESSION_SECRET_MAX, type SessionSecretSource } from '@podium/protocol'
import { QueryFailure, registerQueryKind } from './machine-queries/kinds'
import { sessionRuntimeDir } from './session-posture'

export const SESSION_SECRET_TTL_MS = 24 * 3600_000

const secretsDir = (settingsDir: string, sessionId: string): string =>
  join(sessionRuntimeDir(settingsDir, sessionId), 'secrets')

/** What 1Password's `op` answers for a reference, on this machine and as this machine's user. */
function readOnePassword(reference: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'op',
      ['read', '--no-newline', reference],
      { encoding: 'utf8', signal, maxBuffer: SESSION_SECRET_MAX * 4 },
      (error, stdout) => {
        if (!error) return resolve(stdout)
        // `op`'s own words can name the vault and the item, so they are not passed on.
        reject(
          new QueryFailure(
            (error as NodeJS.ErrnoException).code === 'ENOENT'
              ? "The 1Password command line tool (op) is not installed on the session's machine."
              : "1Password could not read this reference. Check it, and that op is signed in on the session's machine.",
          ),
        )
      },
    )
  })
}

export async function writeSessionSecret(
  settingsDir: string,
  request: { sessionId: string; name: string; source: SessionSecretSource },
  signal: AbortSignal,
): Promise<string> {
  const { sessionId, name, source } = request
  // The id names a folder: never one that leads out of the runtime folders.
  if (basename(sessionId) !== sessionId || sessionId === '.' || sessionId === '..')
    throw new QueryFailure('This is not a session of this machine.')
  const value = 'value' in source ? source.value : await readOnePassword(source.reference, signal)
  if (value === '') throw new QueryFailure('1Password has no value there.')
  if (value.length > SESSION_SECRET_MAX) throw new QueryFailure('This secret is too long.')
  signal.throwIfAborted()
  const dir = secretsDir(settingsDir, sessionId)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700)
  const path = join(dir, name)
  const temp = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, value, { mode: 0o600, flag: 'wx' })
    await rename(temp, path)
  } catch {
    await rm(temp, { force: true }).catch(() => {})
    throw new QueryFailure('The machine could not write the secret to its disk.')
  }
  return path
}

/** Remove every secret older than {@link SESSION_SECRET_TTL_MS}. Best effort. */
export async function sweepSessionSecrets(settingsDir: string, now = Date.now()): Promise<void> {
  const list = (dir: string): Promise<string[]> => readdir(dir).catch(() => [])
  for (const sessionId of await list(join(settingsDir, 'session-instructions'))) {
    const dir = secretsDir(settingsDir, sessionId)
    for (const name of await list(dir)) {
      const path = join(dir, name)
      const written = await stat(path).catch(() => undefined)
      if (written && now - written.mtimeMs > SESSION_SECRET_TTL_MS)
        await rm(path, { force: true }).catch(() => {})
    }
  }
}

registerQueryKind(MACHINE_QUERY_KINDS.sessionSecret, async (request, ctx) => {
  if (ctx.settingsDir === undefined)
    throw new QueryFailure('This daemon has no folder for a session secret.')
  return { path: await writeSessionSecret(ctx.settingsDir, request, ctx.signal) }
})
