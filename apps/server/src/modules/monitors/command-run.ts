/**
 * ONE RUN OF A COMMAND MONITOR IS ONE MACHINE COMMAND (POD-161). The planning is `sources/command.ts`,
 * the machine's half `apps/daemon/src/runtime/monitor-run-command.ts`.
 *
 * THE HAND-OVER DECIDES AGAIN, from rows, in the transaction that sends it: the monitor is on, its
 * content is approved, and its person may still use the machine. What is sent is built from the
 * monitor's row, not from the command's stored body.
 *
 * No status record: the monitor's own row says how its last run went (`monitorShow`), and a failure
 * is told by its notices. Loaded by every process that composes a ledger, since any may end it.
 */
import { asSessionId } from '@podium/model'
import { MonitorRunCommandBody } from '@podium/protocol/daemon'
import type { SessionStore } from '../../store'
import { defineCommandKind, onCommandEnded, PrepareRefusal } from '../machine-commands'
import { isExpired } from './engine'
import { isApproved, MONITOR_RUN_KIND, scheduleCommand } from './sources/command'

async function preparedBody(
  store: SessionStore,
  commandId: string,
  stored: unknown,
): Promise<MonitorRunCommandBody> {
  const { monitorId } = MonitorRunCommandBody.parse(stored)
  const row = await store.monitorCommands.get(monitorId)
  const monitor = await store.events.getSubscription(monitorId)
  if (!row || row.commandId !== commandId || !monitor?.enabled || isExpired(monitor, Date.now()))
    throw new PrepareRefusal('monitor-off')
  const session = await store.sessions.getSession(asSessionId(monitor.subscriberId))
  if (!session || session.deletedAt || session.status === 'exited' || session.archived)
    throw new PrepareRefusal('monitor-off')
  if (session.ownerUserId !== row.userId || !(await isApproved(store, row)))
    throw new PrepareRefusal('not-approved')
  return { monitorId, folder: row.folder, command: row.command }
}

defineCommandKind<MonitorRunCommandBody>({
  kind: MONITOR_RUN_KIND,
  schema: MonitorRunCommandBody,
  recheck: 'use',
  prepare: async (command, store) => await preparedBody(store, command.id, command.body),
})

onCommandEnded(MONITOR_RUN_KIND, async (command, { store }) => {
  const body = MonitorRunCommandBody.safeParse(command.body)
  if (body.success) await scheduleCommand(store, body.data.monitorId)
})
