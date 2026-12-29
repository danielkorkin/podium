/** The Apple push commands on the plain path (ADR 12 D8). Routes: `trpc.ts`. */
import { asUserId } from '@podium/model'
import { TRPCError } from '@trpc/server'
import { definePlainFamily } from '../plain-command/declare'
import { APPLE_PUSH_COMMANDS_TRPC, type ApplePushState } from './registry'

export const APPLE_PUSH_PLAIN_FAMILY = definePlainFamily({
  family: 'applePush',
  service: (state): ApplePushState => ({
    store: state.store,
    callerUserId: asUserId(state.caller.userId),
    requireAdmin: () => {
      if (state.principal.kind !== 'user' || state.principal.capability.role !== 'admin') {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'Administrator required' })
      }
    },
  }),
  commands: APPLE_PUSH_COMMANDS_TRPC,
})
