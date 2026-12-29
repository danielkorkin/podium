/**
 * A PERSON TAKES BACK A COMMAND THEY APPROVED, by its content (POD-165), on the sync write entry
 * point. Every monitor of theirs that lives by it is paused, as `issues.monitorRevoke` does from one
 * of those monitors. {@link personOf} refuses an agent, a session's capability and support.
 */
import { monitorCommandsCommands } from '@podium/commands'
import type { ApiServices } from '../../api-services'
import type { SessionStore } from '../../store'
import { withdrawMonitorCommand } from '../monitors/sources/command'
import { personOf } from '../project-commands/sync-write'
import { SyncWriteRefused } from '../sync-write/entry'
import { NO_TARGET, refuseTarget, type SyncWriteRegistry } from '../sync-write/registry'

const PERSON_ONLY = refuseTarget({
  kind: 'unauthorized',
  message: 'Only the person who approved a command, signed in as themselves, can take it back.',
})

export function registerMonitorCommandsCommands(
  registry: SyncWriteRegistry,
  store: SessionStore,
  services: Pick<ApiServices, 'issues'>,
): void {
  registry.register({
    name: 'monitorCommands.withdraw',
    def: monitorCommandsCommands.defs.withdraw,
    target: (_input, { principal }) =>
      personOf(principal) === undefined ? PERSON_ONLY : NO_TARGET,
    handle: async (ctx, { hash }) => {
      const person = personOf(ctx.principal)
      if (person === undefined) throw new SyncWriteRefused(PERSON_ONLY.syncWriteRefused)
      const paused = await withdrawMonitorCommand(
        {
          store,
          now: Date.now(),
          pause: async (id) =>
            await services.issues.attention.subscriptionSetEnabled(ctx.ledger, id, false),
        },
        person,
        hash,
      )
      if (paused === undefined)
        throw new SyncWriteRefused({
          kind: 'conflict',
          message: 'this command is not approved any more',
        })
      return { paused }
    },
  })
}
