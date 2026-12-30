/** A setup script ended: its result is saved and the session starts that waited for it go on.
 * Apart from `project-hooks.ts`, which the start itself imports to ask for the setup. */
import { ProjectHookBody } from '@podium/protocol/daemon'
import { onCommandEnded } from '../machine-commands/kinds'
import { releaseStartWaits, startsWaitingOn } from '../sessions/login-start'
import { hookReportOf, SETUP } from './project-hooks'

onCommandEnded(SETUP, async (command, { store }) => {
  const { machineId, id } = command
  const body = ProjectHookBody.parse(command.body)
  await store.settings.saveProjectReceipt(machineId, { ...body, setup: hookReportOf(command) })
  const rows = await startsWaitingOn(store, machineId, id)
  if (!rows.length) return
  const now = new Date(command.endedAt ?? Date.now()).toISOString()
  await releaseStartWaits(store, machineId, rows, now)
})
