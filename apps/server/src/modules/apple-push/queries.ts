/**
 * THE APPLE PUSH QUERIES (POD-177). `applePush.status` is for every member: can this server push,
 * and to which app. `applePush.settings` is for administrators: the IDs that were entered. The key
 * is in neither.
 */
import type { TransportTag } from '@podium/commands'
import { z } from 'zod'
import { applePushSettings, applePushStatus } from './config'
import type { ApplePushState } from './registry'

const SERVED_ON: readonly TransportTag[] = ['trpc']
const noInput = z.object({}).passthrough().optional()

const query = <Out>(run: (state: ApplePushState) => Out) => ({
  input: noInput,
  exposure: SERVED_ON,
  run,
})

export const APPLE_PUSH_QUERIES = {
  status: query(async (state) => await applePushStatus(state.store)),
  settings: query(async (state) => {
    state.requireAdmin()
    return await applePushSettings(state.store)
  }),
}
