import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asSessionId } from '@podium/model'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hookKeys } from './hook-key'

describe('hook keys', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'hook-key-'))
  })
  afterEach(async () => await rm(dir, { recursive: true, force: true }))
  const [one, two] = [asSessionId('s1'), asSessionId('s2')]

  it('are one per session, the same after a restart, and other ones on another machine', async () => {
    const [keys, atOnce] = await Promise.all([hookKeys(dir), hookKeys(dir)])
    expect(keys(one)).not.toBe(keys(two))
    expect(atOnce(one)).toBe(keys(one))
    expect((await hookKeys(dir))(one)).toBe(keys(one))
    expect((await hookKeys(join(dir, 'other')))(one)).not.toBe(keys(one))
  })

  it.skipIf(process.platform === 'win32')('come from a secret only its owner reads', async () => {
    await hookKeys(dir)
    expect((await stat(join(dir, 'hook-secret'))).mode & 0o777).toBe(0o600)
  })

  it('are never made from a damaged secret', async () => {
    await writeFile(join(dir, 'hook-secret'), '')
    await expect(hookKeys(dir)).rejects.toThrow('damaged')
  })
})
