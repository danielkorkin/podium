import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '@podium/runtime/sqlite'
import { describe, expect, it } from 'vitest'
import { detectOpencodeLogin } from './auth.js'

async function authHome(auth: unknown): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'podium-opencode-auth-'))
  const root = join(home, '.local', 'share', 'opencode')
  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'auth.json'), JSON.stringify(auth))
  return home
}

/** OpenCode 2's `credential` table, as 2.6.7 creates it. */
async function databaseHome(rows: [provider: string, value: unknown][]): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'podium-opencode-db-'))
  const root = join(home, '.local', 'share', 'opencode')
  await mkdir(root, { recursive: true })
  const db = openDatabase(join(root, 'opencode.db'))
  db.exec(`CREATE TABLE credential (id text PRIMARY KEY, integration_id text, label text NOT NULL,
    value text NOT NULL, connector_id text, method_id text, active integer,
    time_created integer NOT NULL, time_updated integer NOT NULL)`)
  for (const [provider, value] of rows)
    db.prepare('INSERT INTO credential VALUES (?, ?, ?, ?, NULL, NULL, 1, 0, 0)').run(
      `cred_${provider}`,
      provider,
      'person@example.com',
      JSON.stringify(value),
    )
  db.close()
  return home
}

describe('OpenCode login detection', () => {
  it('reports configured provider names without exposing credential values', async () => {
    const home = await authHome({
      'opencode-go': { type: 'api', key: 'test-secret' },
      openrouter: { type: 'oauth', access: 'test-access' },
    })
    expect(detectOpencodeLogin(home)).toEqual({
      state: 'in',
      account: 'OpenCode · opencode-go, openrouter',
    })
  })

  it('reports out when the auth file is absent', async () => {
    const home = await mkdtemp(join(tmpdir(), 'podium-opencode-auth-empty-'))
    expect(detectOpencodeLogin(home)).toEqual({ state: 'out' })
  })

  it('does not treat a provider type without a credential as logged in', async () => {
    const home = await authHome({ 'opencode-go': { type: 'api' } })
    expect(detectOpencodeLogin(home)).toEqual({ state: 'out' })
  })
  it('reads the logins OpenCode 2 keeps in its database', async () => {
    const home = await databaseHome([
      ['opencode', { type: 'oauth', methodID: 'device', access: 'test-access', expires: 1 }],
      ['openrouter', { type: 'key', key: 'test-secret' }],
    ])
    expect(detectOpencodeLogin(home)).toEqual({
      state: 'in',
      account: 'OpenCode · opencode, openrouter',
    })
  })

  it('reports out for a database without a credential', async () => {
    expect(detectOpencodeLogin(await databaseHome([]))).toEqual({ state: 'out' })
    const hollow = await databaseHome([['opencode', { type: 'oauth', methodID: 'device' }]])
    expect(detectOpencodeLogin(hollow)).toEqual({ state: 'out' })
  })

  it('reports unknown, not out, when the database cannot be read', async () => {
    const home = await authHome({})
    await writeFile(join(home, '.local', 'share', 'opencode', 'opencode.db'), 'not a database')
    expect(detectOpencodeLogin(home)).toEqual({ state: 'unknown' })
  })
})
