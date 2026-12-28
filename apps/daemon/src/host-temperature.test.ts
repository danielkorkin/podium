import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createHostTemperatureSampler,
  parseMacTemperature,
  readLinuxTemperature,
} from './host-temperature'

describe('readLinuxTemperature', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'podium-sysfs-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  const put = (files: Record<string, string | number>): void => {
    for (const [path, value] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), `${value}\n`)
    }
  }

  it('reports the hottest CPU sensor with its limit, ignoring other devices', async () => {
    put({
      'hwmon/hwmon0/name': 'nvme',
      'hwmon/hwmon0/temp1_input': 91_000,
      'hwmon/hwmon1/name': 'coretemp',
      'hwmon/hwmon1/temp1_input': 61_000,
      'hwmon/hwmon1/temp1_crit': 100_000,
      'hwmon/hwmon1/temp2_input': 72_500,
      'hwmon/hwmon1/temp2_crit': 105_000,
    })
    expect(await readLinuxTemperature(root)).toEqual({ celsius: 72.5, criticalCelsius: 105 })
  })

  it('prefers the real AMD die temperature over the offset fan-control one', async () => {
    put({
      'hwmon/hwmon0/name': 'k10temp',
      'hwmon/hwmon0/temp1_input': 87_000,
      'hwmon/hwmon0/temp1_label': 'Tctl',
      'hwmon/hwmon0/temp2_input': 60_000,
      'hwmon/hwmon0/temp2_label': 'Tdie',
    })
    expect(await readLinuxTemperature(root)).toEqual({ celsius: 60 })
  })

  it('falls back to thermal zones, naming the CPU before the ACPI zone', async () => {
    put({
      'thermal/thermal_zone0/type': 'acpitz',
      'thermal/thermal_zone0/temp': 80_000,
      'thermal/thermal_zone1/type': 'cpu-thermal',
      'thermal/thermal_zone1/temp': 55_000,
      'thermal/thermal_zone1/trip_point_0_type': 'passive',
      'thermal/thermal_zone1/trip_point_0_temp': 70_000,
      'thermal/thermal_zone1/trip_point_1_type': 'critical',
      'thermal/thermal_zone1/trip_point_1_temp': 110_000,
    })
    expect(await readLinuxTemperature(root)).toEqual({ celsius: 55, criticalCelsius: 110 })
  })

  it('drops placeholder limits, and reports nothing without a working sensor', async () => {
    expect(await readLinuxTemperature(root)).toBeUndefined()
    put({ 'thermal/thermal_zone0/type': 'acpitz', 'thermal/thermal_zone0/temp': 0 })
    expect(await readLinuxTemperature(root)).toBeUndefined()
    put({
      'hwmon/hwmon0/name': 'coretemp',
      'hwmon/hwmon0/temp1_input': 50_000,
      'hwmon/hwmon0/temp1_crit': 0,
    })
    expect(await readLinuxTemperature(root)).toEqual({ celsius: 50 })
  })
})

describe('parseMacTemperature', () => {
  it('takes the hottest die sensor and the system verdict', () => {
    const stdout = JSON.stringify({
      thermalState: 2,
      sensors: [
        ['PMU tdev3', -9199.4],
        ['PMU tdie1', 88.21],
        ['PMU tdie2', 91.47],
        ['gas gauge battery', 99],
      ],
    })
    expect(parseMacTemperature(stdout)).toEqual({ celsius: 91.5, pressure: 'serious' })
  })

  it('keeps the verdict when no sensor answers, and survives garbage', () => {
    expect(parseMacTemperature('{"thermalState":0,"sensors":[]}')).toEqual({ pressure: 'nominal' })
    expect(parseMacTemperature('{"thermalState":9}')).toBeUndefined()
    expect(parseMacTemperature('null')).toBeUndefined()
    expect(parseMacTemperature('execution error')).toBeUndefined()
  })
})

describe('createHostTemperatureSampler', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('reads behind the heartbeat, at most every thirty seconds', async () => {
    let at = 0
    const read = vi.fn(async () => ({ celsius: 50 }))
    const sample = createHostTemperatureSampler(read, () => at)
    expect(sample()).toBeUndefined()
    await settle()
    at = 5_000
    expect(sample()).toEqual({ celsius: 50 })
    expect(read).toHaveBeenCalledTimes(1)
    at = 30_000
    sample()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('never reports a reading from before a long unwatched gap', async () => {
    let at = 0
    const sample = createHostTemperatureSampler(
      async () => ({ celsius: 50 }),
      () => at,
    )
    sample()
    await settle()
    at = 3_600_000
    expect(sample()).toBeUndefined()
    await settle()
    at += 5_000
    expect(sample()).toEqual({ celsius: 50 })
  })

  it('reports nothing after a failed read, and tries again', async () => {
    let at = 0
    const read = vi.fn(async () => ({ celsius: 50 })).mockRejectedValueOnce(new Error('gone'))
    const sample = createHostTemperatureSampler(read, () => at)
    sample()
    await settle()
    at = 30_000
    expect(sample()).toBeUndefined()
    await settle()
    expect(sample()).toEqual({ celsius: 50 })
  })
})
