/** The settings screen's read (POD-18): the caller's own commands for a project, a person only. */
import { projectCommandsGetInput } from '@podium/commands'
import { TRPCError } from '@trpc/server'
import type { FamilyState } from '../derived-family'
import { defineQuery } from '../query-table'
import { personOf } from './sync-write'

const q = defineQuery<FamilyState>()

export const PROJECT_COMMANDS_QUERIES = {
  get: q(projectCommandsGetInput, async (s, { repoId }) => {
    const person = personOf(s.principal)
    if (person === undefined) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: 'Only a person reads their own project commands.',
      })
    }
    const { approved, overrides } = await s.store.projectCommands.grant(person, repoId)
    return { overrides: overrides ?? null, approvals: approved.length }
  }),
} as const
