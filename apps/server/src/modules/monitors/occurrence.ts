/** WHAT A MONITOR SOURCE REPORTS (POD-155): the seam between a family of events and the engine. */
import type { IssueId, MonitorFacts, SessionId, UserId } from '@podium/model'
import type { StewardEvent } from '../../steward-events'
import type { SessionStore, Subscription } from '../../store'

/**
 * Starts the key of a notice that says its monitor was paused by its source. It is sent though the
 * monitor is off, and it is not the notice a `once` monitor waits for.
 */
export const PAUSED_OCCURRENCE = 'paused:'

/** Starts the key of the last notice of a monitor that tells of its end; sent, it takes the monitor with it. */
export const ENDED_OCCURRENCE = 'ended:'
/** That end, when the agent's task was finished: no reason to wake the agent. */
export const ENDED_WITH_TASK = `${ENDED_OCCURRENCE}task`

/** One thing that happened, once. */
export interface MonitorOccurrence {
  /** The catalogue name, without a `:<value>` suffix. */
  readonly event: string
  /**
   * Names this occurrence and no other, for ever: a source that reports it again (a retry, a
   * replay) uses the same key and nobody is told twice. A later occurrence has another key.
   */
  readonly key: string
  readonly at: string
  /** The session it is about. The engine reads its task, its owner and its name. */
  readonly sessionId?: SessionId
  /** The task it is about. The engine reads its assignee and its name. */
  readonly issueId?: IssueId
  /** The repo id, machine id or plan (credential or account id) it is about. */
  readonly places?: readonly string[]
  /** Whose work it is, when it is about neither a session nor a task: for `mine`. */
  readonly ownerUserId?: UserId
  /** Only this monitor asked for it (a timer, a command): sources are not matched. */
  readonly monitorId?: string
  /** What the filters and the text read. `name` only when it is about neither of the two. */
  readonly facts: Partial<MonitorFacts>
  /** The session whose act this was. It is not told. */
  readonly causedBySessionId?: SessionId
}

/** One family of events. One file in `sources/`, listed in `sources/index.ts`. */
export interface MonitorSource {
  /** The catalogue family whose events this file reports. */
  readonly family: string
  /** The occurrences in one row of the durable event log, which the steward reads in order. */
  readonly fromLog?: (event: StewardEvent) => readonly MonitorOccurrence[]
  /**
   * A monitor of this family was added or turned on again, or its session runs again after it had
   * exited: where a source that works by due jobs schedules its first one. The job asks
   * `MonitorEngine.active` and stops when it gets nothing, so there is no matching "stopped" call.
   * It may be called for a monitor whose job is already scheduled, and must then change nothing.
   */
  readonly started?: (store: SessionStore, monitor: Subscription) => Promise<void>
}
