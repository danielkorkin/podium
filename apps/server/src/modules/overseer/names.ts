/** What people call the sessions and tasks that a log is about (POD-247): its entries hold ids. */
import type { IssueId } from '@podium/model'
import { formatIssueRef } from '@podium/protocol'
import type { SessionStore } from '../../store'

export interface LogNames {
  /** By session id: its name, or the title it has given itself. */
  readonly sessions: Readonly<Record<string, string>>
  /** By task id: `POD-12`. */
  readonly tasks: Readonly<Record<string, string>>
}

export async function namesIn(
  store: Pick<SessionStore, 'sessions' | 'issues' | 'repos'>,
  entries: readonly {
    readonly sessionId?: string | null | undefined
    readonly issueId?: string | null | undefined
  }[],
): Promise<LogNames> {
  const sessions = await store.sessions.getSessions([
    ...new Set(entries.flatMap(({ sessionId }) => sessionId ?? [])),
  ])
  const issues = await store.issues.getIssues([
    ...new Set(entries.flatMap(({ issueId }) => (issueId ? [issueId as IssueId] : []))),
  ])
  const prefixOf = await store.repos.prefixResolver()
  return {
    sessions: Object.fromEntries(
      [...sessions].flatMap(([id, row]) => {
        const name = (row.name || row.title || '').replace(/\s+/g, ' ').trim()
        return name ? [[id, name.length > 80 ? `${name.slice(0, 79)}…` : name]] : []
      }),
    ),
    tasks: Object.fromEntries(
      [...issues].map(([id, issue]) => {
        const prefix = prefixOf(issue.repoPath)
        return [id, prefix ? formatIssueRef(prefix, issue.seq) : `#${issue.seq}`]
      }),
    ),
  }
}
