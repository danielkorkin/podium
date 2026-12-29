/** The settings screen's read (POD-165): the commands the caller approved for monitors, a person only. */
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import type { FamilyState } from '../derived-family'
import { approvedCommandsOf } from '../monitors/sources/command'
import { personOf } from '../project-commands/sync-write'
import { defineQuery } from '../query-table'

const q = defineQuery<FamilyState>()

export const MONITOR_COMMANDS_QUERIES = {
  approved: q(z.void(), async (s) => {
    const person = personOf(s.principal)
    if (person === undefined)
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: 'Only a person reads the commands they approved, signed in as themselves.',
      })
    return await approvedCommandsOf(s.store, person)
  }),
} as const
