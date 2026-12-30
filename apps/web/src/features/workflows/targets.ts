/**
 * WHAT A WORKFLOW OR A TRIGGER POINTS AT, BY NAME.
 *
 * Both screens store an id and used to show it. These readers answer the two
 * questions a person has: what is this one called, and which can I pick. A list
 * holds ids; each row reads its own name from the shared model.
 */

import type { SessionView } from '@podium/client-core/session-values'
import { sessionDisplayName } from '@podium/client-core/values'
import { ISSUE_SEARCH_MIN_LENGTH } from '@podium/client-graph/issue-search'
import { readIssueSearchChoiceIds } from '@podium/client-graph/issue-search-choices'
import { here, omitGone } from '@podium/client-graph/lookup'
import { LOADING } from '@podium/client-graph/worklist/rollup'
import { parseSessionRef } from '@podium/protocol'
import { useCallback } from 'react'
import { useWorklistPoolProjection } from '@/app/store-worklist-pool'

type Pool = Parameters<Parameters<typeof useWorklistPoolProjection>[0]>[0]

export type TargetKind = 'issue' | 'repository' | 'session'

/** What each kind is called in a sentence. */
export const TARGET_WORD: Record<TargetKind, string> = {
  issue: 'task',
  repository: 'project',
  session: 'session',
}

/** As many as a list shows before typing is the faster way. */
const PAGE = 40

/** Its name; null when this person cannot see it, or it is gone. */
export function targetName(
  pool: Pool,
  kind: TargetKind,
  id: string,
): string | null | typeof LOADING {
  if (kind === 'issue') {
    const row = omitGone(pool.row('issue', id))
    if (row === LOADING) return LOADING
    return (row && here(pool.model('issue', id))?.title) || null
  }
  if (kind === 'repository') return here(pool.model('repo', id))?.name || null
  const session = here(pool.model('session', id))
  return session ? sessionDisplayName(session as unknown as SessionView) : null
}

/** Its number and project, or a session's task: names repeat, and this tells them apart. */
function targetNote(pool: Pool, kind: TargetKind, id: string): string {
  if (kind === 'repository') return ''
  const issueId = kind === 'issue' ? id : here(pool.model('session', id))?.issueId
  if (!issueId) return ''
  const row = omitGone(pool.row('issue', issueId))
  const repoId = row && row !== LOADING ? row.repoId : undefined
  const project = repoId ? here(pool.model('repo', repoId))?.name : undefined
  return [here(pool.model('issue', issueId))?.displayRef, project].filter(Boolean).join(' · ')
}

export interface TargetChoices {
  readonly ids: readonly string[]
  readonly pending: boolean
  /** The full search failed: these are only the matches this device holds. */
  readonly partial: boolean
}

/** The ones a person can pick, best first, that match what they typed. */
export function targetChoices(pool: Pool, kind: TargetKind, query: string): TargetChoices {
  const text = query.trim().toLowerCase()
  const named = (id: string): string => {
    const name = targetName(pool, kind, id)
    return typeof name === 'string' ? name : ''
  }
  const matches = (id: string): boolean =>
    named(id) !== '' &&
    (text === '' || `${named(id)} ${targetNote(pool, kind, id)}`.toLowerCase().includes(text))

  if (kind === 'issue') {
    const found = readIssueSearchChoiceIds(pool, query)
    const ids: string[] = []
    for (const id of found.ids) {
      if (ids.length >= PAGE) break
      const row = omitGone(pool.row('issue', id))
      if (!row || row === LOADING || row.archived || row.deletedAt || row.isDraftVessel) continue
      // Finished tasks start no more agents: they show only when searched for.
      if (text === '' && row.closedAt) continue
      ids.push(id)
    }
    return {
      ids,
      pending: found.pending,
      partial: text.length >= ISSUE_SEARCH_MIN_LENGTH && !found.pending && !found.complete,
    }
  }
  if (kind === 'repository') {
    const ids = [...(pool.tables.repo?.keys() ?? [])].filter(matches)
    return {
      ids: ids.sort((a, b) => named(a).localeCompare(named(b))),
      pending: false,
      partial: false,
    }
  }
  // The running ones are few and are listed; any other is found by its exact reference, so no
  // read here follows every session the device holds (POD-7088).
  const ref = query.trim().toUpperCase()
  const referenced = parseSessionRef(ref) ? pool.queries.sessionReferenceId(ref) : undefined
  const row = referenced ? omitGone(pool.row('session', referenced)) : undefined
  const running = pool.queries
    .ids({ kind: 'headerSessions' })
    .filter((id) => id !== referenced && !pool.queries.collapsed(id) && matches(id))
    .sort((a, b) => (pool.queries.orderKey(a) < pool.queries.orderKey(b) ? -1 : 1))
  return {
    ids: [...(referenced && row && row !== LOADING ? [referenced] : []), ...running].slice(0, PAGE),
    pending: row === LOADING,
    partial: false,
  }
}

export function useTargetName(kind: TargetKind, id: string): string | null | typeof LOADING {
  const read = useCallback((pool: Pool) => targetName(pool, kind, id), [kind, id])
  return useWorklistPoolProjection<string | null | typeof LOADING>(read, LOADING)
}

export function useTargetNote(kind: TargetKind, id: string): string {
  const read = useCallback((pool: Pool) => targetNote(pool, kind, id), [kind, id])
  return useWorklistPoolProjection(read, '')
}

const WAITING: TargetChoices = { ids: [], pending: true, partial: false }

/** Read only while the list is open: a closed picker follows nothing. */
export function useTargetChoices(kind: TargetKind, query: string, open: boolean): TargetChoices {
  const read = useCallback(
    (pool: Pool) => (open ? targetChoices(pool, kind, query) : WAITING),
    [kind, query, open],
  )
  return useWorklistPoolProjection(read, WAITING)
}
