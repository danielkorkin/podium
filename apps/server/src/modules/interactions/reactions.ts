import { asSessionId, parseUserPreferencesRowId } from '@podium/model'
import { sessions, userPreferences } from '../../migrations/schema'
import { AWAY_PREFERENCE } from '../away/actor'
import { defineReaction } from '../reactions/define'
import { endHoldsUnlessAway } from './permission-holds'
import { closeInteractionsOfSession } from './session-ended'

export const interactionsCloseForEndedSession = defineReaction({
  id: 'interactions.close-for-ended-session',
  description: 'Close the open questions of a session once it has ended.',
  on: {
    kind: 'session',
    sources: [{ table: sessions, ops: ['u', 'd'], columns: [sessions.status] }],
  },
  key: 'record',
  maxItems: 1,
  run: async (ctx) => {
    const store = ctx.store
    if (store === undefined) throw new Error('session follow-ups require a workspace')
    const sessionId = asSessionId(ctx.recordId)
    return await ctx.commit(async () => {
      const session = await store.sessions.getSession(sessionId)
      if (session !== undefined && session.status !== 'exited') return
      await closeInteractionsOfSession(store, sessionId)
    }, 'done')
  },
})

export const interactionsEndPermissionHolds = defineReaction({
  id: 'interactions.end-permission-holds',
  description: 'Leave waiting tool permissions to the terminal once their person is back.',
  on: {
    kind: 'userPreferences',
    sources: [{ table: userPreferences, ops: ['i', 'u'], columns: [userPreferences.value] }],
  },
  when: (change) => {
    const value = change.value as Readonly<Record<string, unknown>> | undefined
    return change.op !== 'remove' && (value === undefined || value[AWAY_PREFERENCE] === false)
  },
  key: 'record',
  maxItems: 1,
  run: async (ctx) => {
    const store = ctx.store
    if (store === undefined) throw new Error('permission holds require a workspace')
    const { userId } = parseUserPreferencesRowId(ctx.recordId)
    return await ctx.commit(async () => await endHoldsUnlessAway(store, userId), 'done')
  },
})
