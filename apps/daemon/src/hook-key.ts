/**
 * WHOSE HOOK IS THIS (POD-248)? Each session's hook address carries a key of its own, so the
 * ingest can tell a session's hook from a post made for it by another. The key is derived from one
 * owner-only secret of this machine: a daemon that restarts knows the keys of the agents that
 * lived on, and an agent is never told the secret, only its own session's address.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SessionId } from '@podium/model'

const SECRET_BYTES = 32

export async function hookKeys(dir: string): Promise<(sessionId: SessionId) => string> {
  const path = join(dir, 'hook-secret')
  const read = async (): Promise<string | undefined> => {
    const text = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined
      throw error
    })
    if (text !== undefined && !/^[0-9a-f]{64}$/.test(text))
      throw new Error(`the hook secret at ${path} is damaged; remove it and start again`)
    return text
  }
  let secret = await read()
  if (secret === undefined) {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    // Written whole, then given its name: nobody reads half a secret, and the first one stays.
    const written = `${path}.${randomUUID()}.tmp`
    await writeFile(written, randomBytes(SECRET_BYTES).toString('hex'), { mode: 0o600, flag: 'wx' })
    await link(written, path)
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error
      })
      .finally(async () => await rm(written, { force: true }))
    secret = await read()
  }
  const key = Buffer.from(secret as string, 'hex')
  return (sessionId) => createHmac('sha256', key).update(`hook\0${sessionId}`).digest('hex')
}
