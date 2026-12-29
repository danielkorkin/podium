/** THE TASK FAMILY (POD-155): the `issue.*` rows of the event log that the catalogue names. */
import { asIssueId, monitorEventOf, monitorLine, type SessionId } from '@podium/model'
import type { MonitorSource } from '../occurrence'

/** The words of an event's payload that a filter or its text reads. */
const FACTS = ['to', 'from', 'reason', 'field', 'question', 'op'] as const

export const issueSource: MonitorSource = {
  family: 'task',
  fromLog: (e) => {
    if (!e.kind.startsWith('issue.') || monitorEventOf(e.kind)?.entry.family !== 'task') return []
    const p = (e.payload ?? {}) as Record<string, unknown>
    // `from` and `to` of a reassignment are people's ids, which are not for the text.
    const names = e.kind === 'issue.stage_changed' ? FACTS : FACTS.slice(2)
    return [
      {
        event: e.kind,
        key: `event:${e.id}`,
        at: e.ts,
        issueId: asIssueId(e.subject),
        facts: Object.fromEntries(
          names.flatMap((name) => {
            const value = p[name]
            return typeof value === 'string' && value ? [[name, monitorLine(value)]] : []
          }),
        ),
        ...(p.causedBySessionId ? { causedBySessionId: p.causedBySessionId as SessionId } : {}),
      },
    ]
  },
}
