import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { HostTemperatureWire } from '@podium/model'

/**
 * How hot this machine's processor is, and the point at which that is dangerous.
 *
 * Linux publishes both in sysfs. macOS publishes neither through an
 * unprivileged command, so a short-lived `osascript` child asks for them; a
 * child rather than FFI, so a fault in the private sensor API cannot take the
 * daemon with it. Windows has no dependable unprivileged reading, and virtual
 * machines usually have no sensor: both report nothing.
 */

/** Outside this range a sensor is absent or broken, not cold or on fire. */
const plausible = (celsius: number): boolean => celsius > 0 && celsius < 150
/** Firmware also publishes placeholder limits (0, 255); those are not limits. */
const plausibleLimit = (celsius: number): boolean => celsius >= 60 && celsius <= 130

const round1 = (value: number): number => Math.round(value * 10) / 10

async function readText(path: string): Promise<string | undefined> {
  try {
    return (await readFile(path, 'utf8')).trim()
  } catch {
    return undefined
  }
}

/** sysfs prints temperatures in thousandths of a degree. */
async function readMilli(path: string): Promise<number | undefined> {
  const text = await readText(path)
  return text ? Number(text) / 1000 : undefined
}

async function entries(path: string): Promise<string[]> {
  try {
    return await readdir(path)
  } catch {
    return []
  }
}

interface SensorReading {
  celsius: number
  limit: number | undefined
}

function hottest(readings: readonly SensorReading[]): HostTemperatureWire | undefined {
  let top: SensorReading | undefined
  for (const reading of readings)
    if (plausible(reading.celsius) && (!top || reading.celsius > top.celsius)) top = reading
  if (!top) return undefined
  return {
    celsius: round1(top.celsius),
    ...(top.limit !== undefined && plausibleLimit(top.limit)
      ? { criticalCelsius: round1(top.limit) }
      : {}),
  }
}

/** Drivers that report the processor; a warm disk or Wi-Fi card is not the CPU. */
const CPU_CHIP = /^(coretemp|k10temp|k8temp|zenpower|cpu.*|soc.*)$/

async function readHwmon(root: string): Promise<SensorReading[]> {
  const readings: SensorReading[] = []
  for (const chip of await entries(root)) {
    const dir = join(root, chip)
    if (!CPU_CHIP.test((await readText(join(dir, 'name'))) ?? '')) continue
    const sensors: (SensorReading & { label: string | undefined })[] = []
    for (const file of await entries(dir)) {
      const sensor = /^(temp\d+)_input$/.exec(file)?.[1]
      if (!sensor) continue
      const celsius = await readMilli(join(dir, file))
      if (celsius === undefined) continue
      sensors.push({
        celsius,
        limit: await readMilli(join(dir, `${sensor}_crit`)),
        label: await readText(join(dir, `${sensor}_label`)),
      })
    }
    // Some AMD parts add a fixed offset to Tctl for fan control. Tdie is the
    // real temperature wherever the driver gives both.
    const hasTdie = sensors.some((sensor) => sensor.label === 'Tdie')
    readings.push(...sensors.filter((sensor) => !(hasTdie && sensor.label === 'Tctl')))
  }
  return readings
}

async function readZones(root: string, wanted: RegExp): Promise<SensorReading[]> {
  const readings: SensorReading[] = []
  for (const zone of await entries(root)) {
    if (!zone.startsWith('thermal_zone')) continue
    const dir = join(root, zone)
    if (!wanted.test((await readText(join(dir, 'type'))) ?? '')) continue
    const celsius = await readMilli(join(dir, 'temp'))
    if (celsius === undefined) continue
    let limit: number | undefined
    for (const file of await entries(dir)) {
      const trip = /^(trip_point_\d+)_type$/.exec(file)?.[1]
      if (trip && (await readText(join(dir, file))) === 'critical')
        limit = await readMilli(join(dir, `${trip}_temp`))
    }
    readings.push({ celsius, limit })
  }
  return readings
}

/** The hottest processor sensor: its driver first, then the kernel's thermal
 * zones, and the motherboard's ACPI zone only when nothing names the CPU. */
export async function readLinuxTemperature(
  sysClass = '/sys/class',
): Promise<HostTemperatureWire | undefined> {
  const zones = join(sysClass, 'thermal')
  return (
    hottest(await readHwmon(join(sysClass, 'hwmon'))) ??
    hottest(await readZones(zones, /x86_pkg_temp|cpu|soc/i)) ??
    hottest(await readZones(zones, /^acpitz$/))
  )
}

/**
 * JavaScript for Automation. `thermalState` is public API and is read first, so
 * it still answers if the private HID sensor calls change or are absent (Intel).
 * 0xff00/5 is Apple's vendor page for temperature sensors; 15 is the
 * temperature event type and 15 << 16 its value field.
 */
const MAC_SCRIPT = `
ObjC.import('Foundation'); ObjC.import('IOKit');
function run() {
  const out = { thermalState: Number($.NSProcessInfo.processInfo.thermalState), sensors: [] };
  try {
    ObjC.bindFunction('IOHIDEventSystemClientCreate', ['id', ['id']]);
    ObjC.bindFunction('IOHIDEventSystemClientSetMatching', ['int', ['id', 'id']]);
    ObjC.bindFunction('IOHIDEventSystemClientCopyServices', ['id', ['id']]);
    ObjC.bindFunction('IOHIDServiceClientCopyProperty', ['id', ['id', 'id']]);
    ObjC.bindFunction('IOHIDServiceClientCopyEvent', ['id', ['id', 'int64', 'int32', 'int64']]);
    ObjC.bindFunction('IOHIDEventGetFloatValue', ['double', ['id', 'int32']]);
    const client = $.IOHIDEventSystemClientCreate($());
    $.IOHIDEventSystemClientSetMatching(client, $({ PrimaryUsagePage: 0xff00, PrimaryUsage: 5 }));
    const services = $.IOHIDEventSystemClientCopyServices(client);
    for (let i = 0; i < Number(services.count); i++) {
      const service = services.objectAtIndex(i);
      const name = ObjC.unwrap($.IOHIDServiceClientCopyProperty(service, $('Product')));
      const event = $.IOHIDServiceClientCopyEvent(service, 15, 0, 0);
      if (name && !event.isNil()) out.sensors.push([name, $.IOHIDEventGetFloatValue(event, 15 << 16)]);
    }
  } catch (e) {}
  return JSON.stringify(out);
}`

/** NSProcessInfoThermalState, in its numeric order. */
const MAC_PRESSURE = ['nominal', 'fair', 'serious', 'critical'] as const
/** Die sensors: "PMU tdie7" on current chips, "pACC MTR Temp Sensor2" on M1. */
const MAC_DIE_SENSOR = /tdie|[pe]ACC MTR|SOC MTR/i

export function parseMacTemperature(stdout: string): HostTemperatureWire | undefined {
  let raw: { thermalState?: unknown; sensors?: unknown }
  try {
    raw = JSON.parse(stdout) ?? {}
  } catch {
    return undefined
  }
  const pressure = MAC_PRESSURE[Number(raw.thermalState)]
  const sensors = (Array.isArray(raw.sensors) ? raw.sensors : []) as [string, number][]
  const die = hottest(
    sensors
      .filter(([name]) => MAC_DIE_SENSOR.test(name))
      .map(([, celsius]) => ({ celsius, limit: undefined })),
  )
  if (!pressure && !die) return undefined
  return { ...die, ...(pressure ? { pressure } : {}) }
}

function readMacTemperature(): Promise<HostTemperatureWire | undefined> {
  return new Promise((resolve) => {
    execFile(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', MAC_SCRIPT],
      { timeout: 5_000 },
      (error, stdout) => resolve(error ? undefined : parseMacTemperature(stdout)),
    )
  })
}

async function readHostTemperature(): Promise<HostTemperatureWire | undefined> {
  if (process.platform === 'linux') return readLinuxTemperature()
  if (process.platform === 'darwin') return readMacTemperature()
  return undefined
}

const REFRESH_MS = 30_000
const EXPIRES_MS = 90_000

/**
 * The newest reading, refreshed behind the heartbeat rather than by it: the
 * heartbeat is synchronous and must not wait for a child process. The first
 * call therefore answers undefined, and so does one after a long unwatched gap,
 * because an hour-old temperature says nothing about whether the machine is hot.
 */
export function createHostTemperatureSampler(
  read: () => Promise<HostTemperatureWire | undefined> = readHostTemperature,
  now: () => number = Date.now,
): () => HostTemperatureWire | undefined {
  let startedAt = Number.NEGATIVE_INFINITY
  let reading = false
  let latest: { at: number; value: HostTemperatureWire | undefined } | undefined
  return () => {
    const at = now()
    if (!reading && (at < startedAt || at - startedAt >= REFRESH_MS)) {
      reading = true
      startedAt = at
      void read()
        .catch(() => undefined)
        .then((value) => {
          latest = { at, value }
          reading = false
        })
    }
    return latest && at >= latest.at && at - latest.at < EXPIRES_MS ? latest.value : undefined
  }
}
