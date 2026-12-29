/** Turning away mode on starts its watch (POD-121). Turned off, the watch's next look reads the
 *  preference; it also forgets what was chosen for that one time away (POD-156). */
import { parseUserPreferencesRowId } from '@podium/model'
import { userPreferences } from '../../migrations/schema'
import { defineReaction } from '../reactions/define'
import { AWAY_PREFERENCE, THIS_TIME_PREFERENCES, watchWhileAway } from './away-mode'

export const awayWatch = defineReaction({
  id: 'away.watch',
  description:
    'Watch the sessions of a person who turned on away mode, and end what they chose for it.',
  on: {
    kind: 'userPreferences',
    sources: [{ table: userPreferences, ops: ['i', 'u'], columns: [userPreferences.value] }],
  },
  // The record holds the person's choices flat, by their dotted path.
  when: (change) => {
    const value = change.value as Readonly<Record<string, unknown>> | undefined
    return (
      change.op !== 'remove' &&
      (value === undefined ||
        value[AWAY_PREFERENCE] === true ||
        THIS_TIME_PREFERENCES.some((key) => value[key] !== undefined))
    )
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
