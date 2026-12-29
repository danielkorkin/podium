/**
 * THE READS A SIGNED-IN PERSON'S `podium away` AND `podium overseer` MAKE (POD-164): of their own run
 * and sessions. The overseer makes the same ones over the relay (`issues/relay-dispatch.ts`).
 */
import type { UserId } from '@podium/model'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import type { FamilyState } from '../derived-family'
import { defineQuery } from '../query-table'
import {
  awayStatus,
  OverseerAgentsInput,
  OverseerLogInput,
  overseerAgents,
  overseerPrompts,
  overseerStatus,
  personLog,
} from './reads'

const q = defineQuery<FamilyState>()
const NoInput = z.object({}).strict().optional()

function person(s: FamilyState): UserId {
  if (s.principal?.kind !== 'user')
    throw new TRPCError({ code: 'FORBIDDEN', message: 'Only a person reads this here.' })
  return s.principal.user
}

export const AWAY_QUERIES = {
  status: q(NoInput, async (s) => await awayStatus(s.store, person(s))),
} as const

export const OVERSEER_QUERIES = {
  status: q(NoInput, async (s) => await overseerStatus(s, person(s))),
  agents: q(
    OverseerAgentsInput.optional(),
    async (s, input) => await overseerAgents(s, person(s), input),
  ),
  prompts: q(NoInput, async (s) => await overseerPrompts(s, person(s))),
  log: q(
    OverseerLogInput.optional(),
    async (s, input) => await personLog(s.store, person(s), input ?? {}),
  ),
} as const
