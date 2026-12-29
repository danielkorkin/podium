import { chmod, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OnePasswordReference, SessionSecretName } from '@podium/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SESSION_SECRET_TTL_MS, sweepSessionSecrets, writeSessionSecret } from './session-secrets'

const SESSION = '00000000-0000-4000-8000-000000000130'
/** Obviously fake. */
const PLANTED = 'sk-FAKE-planted-session-secret-0130'
const REFERENCE = 'op://Private vault/Stripe/api key'
const live = new AbortController().signal

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'session-secret-'))
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})

/** A stand-in for 1Password's `op`, first on PATH. */
async function fakeOp(script: string): Promise<void> {
  const op = join(root, 'op')
  await writeFile(op, `#!/bin/sh\n${script}\n`)
  await chmod(op, 0o755)
  vi.stubEnv('PATH', `${root}:/usr/bin:/bin`)
}
const give = (name: string, source: { value: string } | { reference: string }) =>
  writeSessionSecret(root, { sessionId: SESSION, name, source }, live)

describe('a secret given to a session', () => {
  it('is an owner-only file holding exactly the value; giving it again replaces it', async () => {
    const pem = '-----BEGIN KEY-----\nabc\n-----END KEY-----\n'
    const path = await give('DEPLOY_KEY', { value: pem })
    expect(path).toBe(join(root, 'session-instructions', SESSION, 'secrets', 'DEPLOY_KEY'))
    expect(await readFile(path, 'utf8')).toBe(pem)
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect((await stat(join(path, '..'))).mode & 0o777).toBe(0o700)
    expect(await give('DEPLOY_KEY', { value: PLANTED })).toBe(path)
    expect(await readFile(path, 'utf8')).toBe(PLANTED)
    expect(await readdir(join(path, '..'))).toEqual(['DEPLOY_KEY'])
  })

  it('never leaves the runtime folders', async () => {
    await expect(
      writeSessionSecret(root, { sessionId: '../..', name: 'A', source: { value: 'x' } }, live),
    ).rejects.toThrow('not a session')
    for (const name of ['../A', 'a/b', '', '1A', 'A B', '.'])
      expect(SessionSecretName.safeParse(name).success).toBe(false)
  })

  it('reads a 1Password reference with op, passed as one argument', async () => {
    await fakeOp('printf "%s|" "$@"')
    const path = await give('STRIPE', { reference: REFERENCE })
    expect(await readFile(path, 'utf8')).toBe(`read|--no-newline|${REFERENCE}|`)
  })

  it('says what went wrong without the reference or op’s words, and writes nothing', async () => {
    await fakeOp(`echo "could not find ${REFERENCE}" >&2; exit 1`)
    const failed = await give('STRIPE', { reference: REFERENCE }).catch((error: Error) => error)
    expect(String(failed)).toMatch(/1Password could not read/)
    expect(String(failed)).not.toContain('Stripe')
    vi.stubEnv('PATH', join(root, 'nowhere'))
    await expect(give('STRIPE', { reference: REFERENCE })).rejects.toThrow('not installed')
    expect(await readdir(root)).toEqual(['op'])
  })

  it('takes only what 1Password allows in a reference', () => {
    for (const ok of [REFERENCE, 'op://v/i/s/f', 'op://v/i/f?attribute=otp'])
      expect(OnePasswordReference.safeParse(ok).success).toBe(true)
    for (const no of ['op://v/i', '--help', 'op://v/i/f\n--x', 'op://v/i/$(id)', 'http://v/i/f'])
      expect(OnePasswordReference.safeParse(no).success).toBe(false)
  })

  it('the sweep removes one older than a day and keeps a new one', async () => {
    const old = await give('OLD', { value: PLANTED })
    const fresh = await give('FRESH', { value: PLANTED })
    const past = (Date.now() - SESSION_SECRET_TTL_MS - 60_000) / 1000
    await utimes(old, past, past)
    await sweepSessionSecrets(root)
    expect(await readdir(join(fresh, '..'))).toEqual(['FRESH'])
    await sweepSessionSecrets(join(root, 'absent'))
  })
})
