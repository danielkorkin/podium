import { errorPhrase } from '@podium/client-core/values'
import { LOADING } from '../loading'
import { here, omitGone } from '../lookup'
import { pendingInteractionCard } from '../notice-card'
import type { MobxPool } from '../pool'
import type { NeedsYouEntry } from './needs-you'

/** The first line with words in it, as one run of text. */
export function firstLine(text: string | null | undefined): string | null {
  for (const line of text?.split('\n') ?? []) {
    const words = line.replace(/\s+/g, ' ').trim()
    if (words) return words
  }
  return null
}

/** What the session's open question card asks, when it has one in memory. */
function openAsk(pool: MobxPool, sessionId: string): string | null {
  const membership = omitGone(pool.row('noticeSession', sessionId))
  if (membership === undefined || membership === LOADING) return null
  const { interactions } = membership as { interactions: readonly string[] }
  for (const id of interactions) {
    const row = omitGone(pool.row('pendingInteraction', id))
    if (row === undefined || row === LOADING) continue
    if (row.sessionId === sessionId && row.status === 'asked')
      return firstLine(pendingInteractionCard(row).detail)
  }
  return null
}

/** What one entry is about: its task, or the Overseer for an item of the overseer's. */
export function needsYouTitle(pool: MobxPool, need: NeedsYouEntry): string {
  return need.issueId === null ? 'Overseer' : pool.issueObject(need.issueId).title
}

/**
 * The words behind one entry of `needsYou`: the question, the command to allow,
 * the first line of the offer, or what went wrong. Null when nobody wrote any;
 * the reason then stands alone. It never decides whether something needs you.
 */
export function needsYouQuestion(pool: MobxPool, need: NeedsYouEntry): string | null {
  if (need.issueId === null) return firstLine(here(pool.model('overseerEntry', need.key))?.body)
  if (need.sessionId === null) return firstLine(pool.issueObject(need.issueId).closeQuestion)
  const session = pool.sessionObject(need.sessionId)
  const state = session.agentState
  if (need.reason === 'failed') {
    const error = state?.error
    return firstLine(error?.detail) ?? errorPhrase(error?.class, 'sentence')
  }
  if (session.status !== 'exited' && state?.phase === 'needs_user') {
    const { need: ask } = state
    return (
      firstLine(ask?.interview?.questions[0]?.question) ??
      firstLine(ask?.ask?.detail) ??
      firstLine(ask?.summary) ??
      openAsk(pool, need.sessionId)
    )
  }
  if (
    session.status !== 'exited' &&
    state?.phase === 'idle' &&
    (state.idle?.kind === 'question' || state.idle?.kind === 'approval')
  )
    return firstLine(state.idle.summary) ?? firstLine(session.offer?.message)
  return openAsk(pool, need.sessionId) ?? firstLine(session.offer?.message)
}
