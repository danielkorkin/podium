/** THE EVENT LOG AS ITS READERS SEE IT: the steward's rules and the monitors' sources. */

/** One row read back from the durable event log (`podium_events`). */
export interface StewardEvent {
  id: number
  ts: string
  kind: string
  subject: string
  repoPath: string | null
  payload: unknown
}
