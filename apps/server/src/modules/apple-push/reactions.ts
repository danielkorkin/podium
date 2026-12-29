/** The writes that can change a person's Live Activity (POD-177). */
import { issues, offers, sessions, snoozes } from '../../migrations/schema'
import { defineReaction } from '../reactions/define'
import { scheduleActivityLook } from './activity-job-kind'
import { ACTIVITY_SETTLE_MS } from './timing'

export const appleActivityLook = defineReaction({
  id: 'apple-push.activity',
  description: "Bring the Live Activity on people's iPhones up to date with their work.",
  on: [
    {
      kind: 'session',
      sources: [
        {
          table: sessions,
          columns: [
            sessions.status,
            sessions.agentStateJson,
            sessions.archived,
            sessions.deletedAt,
            sessions.issueId,
            sessions.ownerUserId,
          ],
        },
        { table: offers },
      ],
    },
    {
      kind: 'issueProjection',
      sources: [
        {
          table: issues,
          columns: [
            issues.stage,
            issues.closedReason,
            issues.title,
            issues.parentId,
            // Who coordinates decides whose asks reach the person.
            issues.coordinatorSessionId,
            issues.deletedAt,
          ],
        },
      ],
    },
    { kind: 'sessionUserState', sources: [{ table: snoozes }] },
  ],
  // One look for a burst, whoever's work it is: most servers have no phone and stop at one read.
  key: 'workspace',
  delayMs: ACTIVITY_SETTLE_MS,
  maxItems: 1,
  atLimit: 'drop',
  run: async (ctx) => {
    const { store } = ctx
    if (!store) throw new Error('a Live Activity requires a workspace')
    const members = await store.pushDevices.membersWithActivities()
    if (members.length === 0) return 'done'
    return await ctx.commit(async () => {
      for (const userId of members) await scheduleActivityLook(store, userId)
    }, 'done')
  },
})
