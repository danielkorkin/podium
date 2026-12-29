/**
 * THE OVERSEER'S HANDOVER ON THE SYNC WRITE ENTRY POINT (POD-154): `podium overseer handover`.
 *
 * The run is the CALLING session's, found from the capability and never named in the input. It is
 * written once, after the person came back and Podium asked for it; until then the run's log is
 * still growing and the text would be out of date. It is the one write an overseer keeps when its
 * rights end (`overseer-rules.ts`), so every condition is here: the caller is an overseer session,
 * and its person's open run is this session's.
 *
 * TRANSPORTS: the relay only. A person has no overseer session to speak for.
 */
import { type CommandDef, defineCommands } from '@podium/commands'
import { z } from 'zod'
import type { CommandPrincipal } from '../../command-principal'
import type { SessionStore } from '../../store'
import { SyncWriteRefused } from '../sync-write/entry'
import { NO_TARGET, refuseTarget, type SyncWriteRegistry } from '../sync-write/registry'
import { HANDOVER_MAX_CHARS } from './overseer-text'

const HandoverInput = z.object({ handover: z.string().trim().min(1).max(HANDOVER_MAX_CHARS) })

export const overseerCommands = defineCommands('overseer', {
  handover: {
    input: HandoverInput,
    action: 'write',
    exposure: ['relay'],
    conflict: 'single-writer',
    visibility: 'personal',
    cli: { summary: 'Leave the handover of the calling overseer session’s run.' },
  },
} satisfies Record<'handover', CommandDef>)

export const OVERSEER_HANDOVER_COMMAND = 'overseer.handover' as const

const NOT_AN_OVERSEER = refuseTarget({
  kind: 'unauthorized',
  message: 'overseer.handover is only callable by an overseer session',
})

/** The overseer session behind the call and its person, from the capability alone. */
const callerOf = (principal: CommandPrincipal) =>
  principal.kind === 'agent' && principal.capability.overseer === true
    ? { sessionId: principal.agentSessionId, person: principal.onBehalfOf }
    : undefined

export function registerOverseerHandover(
  registry: SyncWriteRegistry,
  store: Pick<SessionStore, 'overseer'>,
): void {
  registry.register({
    name: OVERSEER_HANDOVER_COMMAND,
    def: overseerCommands.defs.handover,
    target: (_input, { principal }) =>
      callerOf(principal) === undefined ? NOT_AN_OVERSEER : NO_TARGET,
    handle: async (ctx, input) => {
      const caller = callerOf(ctx.principal)
      if (caller === undefined) throw new SyncWriteRefused(NOT_AN_OVERSEER.syncWriteRefused)
      const run = await store.overseer.openRun(caller.person)
      if (run?.sessionId !== caller.sessionId)
        throw new SyncWriteRefused({ kind: 'conflict', message: 'this overseer run is over' })
      if (run.handoverAskedAt === null)
        throw new SyncWriteRefused({
          kind: 'conflict',
          message: 'the person is still away; Podium asks for the handover when they are back',
        })
      const saved = await store.overseer.writeHandover(run.id, input.handover, 'overseer')
      if (saved === undefined)
        throw new SyncWriteRefused({ kind: 'conflict', message: 'the handover is already written' })
      return { ok: true as const }
    },
  })
}
