/**
 * START A CHECKOUT'S APP WITH THE PROJECT'S OWN `run` COMMAND (POD-16), for the preview pane.
 *
 * The machine reads the project file and decides with the person's approvals, which this sends
 * along. Approving is a person's own act, signed in as themselves: it names the hash of what the
 * machine showed, and is written only while the machine still has that content.
 */
import { createHash } from 'node:crypto'
import type { MachineId, RepoId, UserId } from '@podium/model'
import {
  definitionContent,
  type PreviewRunAnswer,
  type PreviewRunInput,
  type PreviewRunRequest,
} from '@podium/protocol'
import type { SessionStore } from '../../store'
import { type ControlOutcome, isMachineQueryRefused } from '../machine-queries'

export interface ProjectAppDeps {
  /** The signed-in person; undefined for an agent or support, who start nothing here. */
  readonly person: UserId | undefined
  readonly approvals: Pick<SessionStore['projectCommands'], 'grant' | 'approve'>
  mayUse(machineId: MachineId): Promise<boolean>
  /** The checkout at exactly this path, if the machine still has it. */
  checkout(
    machineId: MachineId,
    root: string,
  ): Promise<{ readonly repoId: RepoId | null; readonly mainCheckout: string } | undefined>
  act(machineId: MachineId, request: PreviewRunRequest): Promise<ControlOutcome<PreviewRunAnswer>>
}

const refused = (message: string): PreviewRunAnswer => ({ state: 'refused', message })

export async function runProjectApp(
  { machineId, root, action, approve }: PreviewRunInput,
  deps: ProjectAppDeps,
): Promise<PreviewRunAnswer> {
  const { person } = deps
  // Nothing to offer them, so the pane shows no button.
  if (person === undefined && action === 'read') return { state: 'none' }
  if (person === undefined)
    return refused('Only a person signed in as themselves runs a project’s commands.')
  const checkout = (await deps.mayUse(machineId)) && (await deps.checkout(machineId, root))
  if (!checkout) return refused('You cannot use this machine, or it no longer has this checkout.')
  const { repoId, mainCheckout } = checkout
  if (!repoId) return { state: 'none' }
  const ask = async (what: PreviewRunRequest['action']): Promise<PreviewRunAnswer> => {
    const grant = await deps.approvals.grant(person, repoId)
    try {
      const outcome = await deps.act(machineId, { root, mainCheckout, action: what, grant })
      return outcome.status === 'answered' ? outcome.answer : refused(outcome.message)
    } catch (error) {
      if (!isMachineQueryRefused(error)) throw error
      return refused(
        error.reason === 'machine-too-old' || error.reason === 'unknown-kind'
          ? 'Update Podium on this machine to run the project’s app from here.'
          : error.message,
      )
    }
  }
  if (approve !== undefined) {
    const now = await ask('read')
    if (now.state === 'needs-approval') {
      const { review } = now
      // Something changed since the person read it: they read it again.
      if (review.hash !== approve) return now
      await deps.approvals.approve(person, repoId, approve, new Date().toISOString(), {
        definition: createHash('sha256').update(definitionContent(review.commands)).digest('hex'),
        scripts: review.scripts,
      })
    } else if (now.state !== 'ready') return now
  }
  return await ask(action)
}
