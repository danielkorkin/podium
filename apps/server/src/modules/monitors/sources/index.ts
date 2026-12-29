/** EVERY MONITOR SOURCE (POD-155). A new family adds its file here; see `../README.md`. */
import { monitorEventOf } from '@podium/model'
import type { StewardEvent } from '../../../steward-events'
import type { SessionStore, Subscription } from '../../../store'
import { scheduleJob } from '../../jobs/schedule'
import { deliveryKey, MONITOR_DELIVERY_JOB } from '../delivery-job-ref'
import type { MonitorOccurrence, MonitorSource } from '../occurrence'
import { commandSource } from './command'
import { gitSource } from './git'
import { issueSource } from './issue'
import { limitsSource } from './limits'
import { sessionSource } from './session'
import { timeSource } from './time'

export const MONITOR_SOURCES: readonly MonitorSource[] = [
  sessionSource,
  issueSource,
  timeSource,
  limitsSource,
  gitSource,
  commandSource,
]

/** What these rows of the event log mean to monitors. */
export const occurrencesInLog = (events: readonly StewardEvent[]): MonitorOccurrence[] =>
  events.flatMap((e) => MONITOR_SOURCES.flatMap((source) => source.fromLog?.(e) ?? []))

/** A monitor was added or turned on: its end is scheduled and its source told, in the same transaction. */
export async function monitorStarted(store: SessionStore, monitor: Subscription): Promise<void> {
  if (monitor.expiresAt)
    await scheduleJob(store.database, MONITOR_DELIVERY_JOB, {
      workspaceId: store.workspaceId,
      key: deliveryKey(monitor),
      payload: undefined,
      due: { at: Date.parse(monitor.expiresAt) },
    })
  const family = monitorEventOf(monitor.event)?.entry.family
  await MONITOR_SOURCES.find((source) => source.family === family)?.started?.(store, monitor)
}
