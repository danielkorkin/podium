import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KeepAwakePolicy } from '@podium/model'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createLidHold } from './lid'

const POLICY = KeepAwakePolicy.parse({ enabled: true, lid: true })
let dir = ''
let bin = ''
let marker = ''

/** A stand-in podium-host that logs its calls; `hold` is what its `lid-hold` does. */
const host = (hold: string) => {
  writeFileSync(
    bin,
    `#!/bin/sh\necho "$@" >> '${dir}/calls'\n[ "$1" = lid-clear ] && exit 0\n${hold}\n`,
  )
  chmodSync(bin, 0o755)
}
const calls = (): string[] =>
  existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n') : []
const holds = () => calls().filter((call) => call.startsWith('lid-hold'))
const lid = () => createLidHold({ hostBin: () => bin, marker })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'podium-lid-'))
  bin = join(dir, 'host')
  marker = join(dir, 'marker')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('keeps one watchdog, beats to it, and ends it by closing its pipe', async () => {
  host(`cat > '${dir}/beats'; touch '${dir}/ended'; echo daemon-gone`)
  const hold = lid()
  hold.hold(POLICY)
  await vi.waitFor(() => expect(holds()).toHaveLength(1))
  hold.hold(POLICY)
  hold.hold(POLICY)
  hold.release()
  await vi.waitFor(() => expect(existsSync(join(dir, 'ended'))).toBe(true))
  expect(readFileSync(join(dir, 'beats'), 'utf8')).toBe('..')
  expect(holds()).toHaveLength(1)
})

it('starts again past a reading that its own last hold left stale', async () => {
  host('echo lease-ended stale')
  const hold = lid()
  await vi.waitFor(() => {
    hold.hold(POLICY)
    expect(holds().length).toBeGreaterThan(1)
  })
  expect(holds()[0]).not.toContain('--ignore-block')
  expect(holds()[1]).toContain('--ignore-block')
})

it('clears the switch when the watchdog is killed', async () => {
  host(`touch '${marker}'; kill -9 $$`)
  lid().hold(POLICY)
  await vi.waitFor(() => expect(calls()).toContain('lid-clear'))
  await vi.waitFor(() => expect(existsSync(marker)).toBe(false))
})

it('clears at start what an earlier daemon left behind, and nothing otherwise', async () => {
  host('exit 3')
  lid()
  writeFileSync(marker, '')
  lid()
  await vi.waitFor(() => expect(existsSync(marker)).toBe(false))
  expect(calls()).toEqual(['lid-clear'])
})

it('asks an older podium-host only once', async () => {
  host('exit 2')
  const hold = lid()
  hold.hold(POLICY)
  await vi.waitFor(() => expect(holds()).toHaveLength(1))
  await new Promise((resolve) => setTimeout(resolve, 200))
  hold.hold(POLICY)
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(holds()).toHaveLength(1)
})
