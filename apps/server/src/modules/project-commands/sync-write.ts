/**
 * A PERSON'S OWN COMMANDS FOR A PROJECT, on the sync write entry point (POD-18). Only a person
 * signed in as themselves, on their own rows: `personOf` refuses an agent's principal, a session's
 * capability and support, before the unit of work and again in the handler.
 */
import { projectCommandsCommands } from '@podium/commands'
import type { UserId } from '@podium/model'
import type { CommandPrincipal } from '../../command-principal'
import type { SessionStore } from '../../store'
import { SyncWriteRefused } from '../sync-write/entry'
import { NO_TARGET, refuseTarget, type SyncWriteRegistry } from '../sync-write/registry'

const PERSON_ONLY = refuseTarget({
  kind: 'unauthorized',
  message: 'Only a person can change their own project commands, signed in as themselves.',
})

/** The person signed in themselves; never an agent, a session's capability or support. */
export function personOf(principal: CommandPrincipal | undefined): UserId | undefined {
  if (principal?.kind !== 'user' || principal.support) return undefined
  return principal.capability.actorSessionId === undefined ? principal.user : undefined
}

export function registerProjectCommandsCommands(
  registry: SyncWriteRegistry,
  deps: { store(): Pick<SessionStore, 'projectCommands'> },
): void {
  const target = (_input: unknown, { principal }: { principal: CommandPrincipal }) =>
    personOf(principal) === undefined ? PERSON_ONLY : NO_TARGET
  const person = (principal: CommandPrincipal): UserId => {
    const user = personOf(principal)
    if (user === undefined) throw new SyncWriteRefused(PERSON_ONLY.syncWriteRefused)
    return user
  }
  registry.register({
    name: 'projectCommands.setOverrides',
    def: projectCommandsCommands.defs.setOverrides,
    target,
    handle: async (ctx, input) => {
      await deps
        .store()
        .projectCommands.setOverrides(
          person(ctx.principal),
          input.repoId,
          input.overrides,
          new Date().toISOString(),
        )
      return { ok: true }
    },
  })
  registry.register({
    name: 'projectCommands.forgetApprovals',
    def: projectCommandsCommands.defs.forgetApprovals,
    target,
    handle: async (ctx, input) => {
      await deps.store().projectCommands.forgetApprovals(person(ctx.principal), input.repoId)
      return { ok: true }
    },
  })
}
