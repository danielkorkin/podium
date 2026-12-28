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

/** A home whose OpenCode database holds these `credential` rows, by provider. */
async function databaseHome(
  rows: Record<string, unknown>,
  opts: { two?: boolean; auth?: unknown } = {},
): Promise<string> {
  const home = await authHome(opts.auth ?? {})
  const db = openDatabase(join(home, '.local', 'share', 'opencode', 'opencode.db'))
  db.exec('CREATE TABLE credential (id TEXT PRIMARY KEY, integration_id TEXT, value TEXT)')
  if (opts.two !== false) db.exec('CREATE TABLE session_v2 (id TEXT PRIMARY KEY)')
  for (const [provider, value] of Object.entries(rows)) {
    db.prepare('INSERT INTO credential VALUES (?, ?, ?)').run(
      `cred_${provider}`,
      provider,
      JSON.stringify(value),
    )
  }
  db.close()
  return home
}

describe('OpenCode login detection', () => {
  it('reads an OpenCode 2 sign-in from its database', async () => {
    const home = await databaseHome({
      openrouter: { type: 'key', key: 'test-secret' },
      anthropic: { type: 'oauth', methodID: 'oauth', access: 'a', refresh: 'r', expires: 1 },
    })
    expect(detectOpencodeLogin(home)).toEqual({
      state: 'in',
      account: 'OpenCode · anthropic, openrouter',
    })
  })

  it('reports out after an OpenCode 2 sign-out, whatever auth.json still says', async () => {
    const home = await databaseHome({}, { auth: { openrouter: { type: 'api', key: 'old' } } })
    expect(detectOpencodeLogin(home)).toEqual({ state: 'out' })
  })

  it('does not count a login whose refresh the provider refused', async () => {
    const home = await databaseHome({
      openai: {
        type: 'oauth',
        methodID: 'chatgpt-browser',
        access: '',
        refresh: '',
        expires: 0,
        metadata: { rejected: true },
      },
    })
    expect(detectOpencodeLogin(home)).toEqual({ state: 'out' })
  })

  it('does not call a locked database signed out', async () => {
    const home = await databaseHome({ openrouter: { type: 'key', key: 'test-secret' } })
    const holder = openDatabase(join(home, '.local', 'share', 'opencode', 'opencode.db'))
    holder.exec('BEGIN EXCLUSIVE')
    expect(detectOpencodeLogin(home)).toEqual({ state: 'unknown' })
    holder.exec('COMMIT')
    holder.close()
    expect(detectOpencodeLogin(home).state).toBe('in')
  })

  it('keeps reading auth.json beside a 1.x database, whose credential table is empty', async () => {
    const home = await databaseHome(
      {},
      { two: false, auth: { openrouter: { type: 'api', key: 'test-secret' } } },
    )
    expect(detectOpencodeLogin(home)).toEqual({ state: 'in', account: 'OpenCode · openrouter' })
  })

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

  it('reports out for a database without a credential', async () => {
    expect(detectOpencodeLogin(await databaseHome({}))).toEqual({ state: 'out' })
    const hollow = await databaseHome({ opencode: { type: 'oauth', methodID: 'device' } })
    expect(detectOpencodeLogin(hollow)).toEqual({ state: 'out' })
  })

  it('reports unknown, not out, when the database cannot be read', async () => {
    const home = await authHome({})
    await writeFile(join(home, '.local', 'share', 'opencode', 'opencode.db'), 'not a database')
    expect(detectOpencodeLogin(home)).toEqual({ state: 'unknown' })
  })
})
