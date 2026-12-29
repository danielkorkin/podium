/** EVERY MONITOR SOURCE (POD-155). A new family adds its file here; see `../README.md`. */
import { monitorEventOf } from '@podium/model'
import type { StewardEvent } from '../../../steward-events'
import type { SessionStore, Subscription } from '../../../store'
import type { MonitorOccurrence, MonitorSource } from '../occurrence'
import { issueSource } from './issue'
import { sessionSource } from './session'

export const MONITOR_SOURCES: readonly MonitorSource[] = [sessionSource, issueSource]

/** What these rows of the event log mean to monitors. */
export const occurrencesInLog = (events: readonly StewardEvent[]): MonitorOccurrence[] =>
  events.flatMap((e) => MONITOR_SOURCES.flatMap((source) => source.fromLog?.(e) ?? []))

/** Tell its source that a monitor was added or turned on, in the same transaction. */
export async function monitorStarted(store: SessionStore, monitor: Subscription): Promise<void> {
  const family = monitorEventOf(monitor.event)?.entry.family
  await MONITOR_SOURCES.find((source) => source.family === family)?.started?.(store, monitor)
}
