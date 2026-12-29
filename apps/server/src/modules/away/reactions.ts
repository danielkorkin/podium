/** Turning away mode on starts its watch (POD-121). Turning it off needs none: the watch's next
 *  look reads the preference. */
import { parseUserPreferencesRowId } from '@podium/model'
import { userPreferences } from '../../migrations/schema'
import { defineReaction } from '../reactions/define'
import { AWAY_PREFERENCE, watchWhileAway } from './away-mode'

export const awayWatch = defineReaction({
  id: 'away.watch',
  description: 'Watch the sessions of a person who turned on away mode.',
  on: {
    kind: 'userPreferences',
    sources: [{ table: userPreferences, ops: ['i', 'u'], columns: [userPreferences.value] }],
  },
  // The record holds the person's choices flat, by their dotted path.
  when: (change) => {
    const value = change.value as Readonly<Record<string, unknown>> | undefined
    return change.op !== 'remove' && (value === undefined || value[AWAY_PREFERENCE] === true)
  },
  key: 'record',
  maxItems: 1,
  run: async (ctx) => {
    const store = ctx.store
    if (store === undefined) throw new Error('away mode requires a workspace')
    const { userId } = parseUserPreferencesRowId(ctx.recordId)
    return await ctx.commit(async () => await watchWhileAway(store, userId), 'done')
  },
})
