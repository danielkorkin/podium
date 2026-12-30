import { AgentKind, HOST_REPOS, machineRejectionMessage, type RepoId } from '@podium/model'
import { MACHINE_QUERY_KINDS as K } from '@podium/protocol'
import { isPrivateOwner } from '../../private-resources'
import { memoryBreakdownRoots } from '../hosts/memory-roots'
import { defineQueryKind, type ForMachineContext, type MayAskInput } from '../machine-queries/kinds'
import { MachineQueryRefused } from '../machine-queries/refusal'
import { skillChoicesFor } from '../sessions/skill-choices'

async function mayUse(input: MayAskInput): Promise<void> {
  if (!(await input.mayUseMachine(input.member, input.machineId)))
    throw new MachineQueryRefused('forbidden', 'You cannot use this machine.')
}

async function mayReadGitHub(input: MayAskInput): Promise<void> {
  await mayUse(input)
  const rejection = await input.machines.capabilityRejection(input.machineId, HOST_REPOS)
  if (rejection === undefined || rejection === 'offline' || rejection === 'reconnecting') return
  throw new MachineQueryRefused(
    'forbidden',
    machineRejectionMessage(
      await input.machines.machineName(input.machineId),
      rejection,
      'read GitHub repositories',
    ),
  )
}

defineQueryKind({
  kind: K.cloudSleepCheck,
  mayAsk: async ({ mayManageMachine, member, machineId, store }) => {
    if (
      !(await mayManageMachine?.(member, machineId)) ||
      !(await store.cloudMachines.get(machineId))
    )
      throw new MachineQueryRefused('forbidden', 'You cannot manage this sandbox.')
  },
})
// Asked by the server for `cloud.deletePreview`, which checked who asks.
defineQueryKind({ kind: K.cloudUnsavedWork })
defineQueryKind({ kind: K.githubStatus, mayAsk: mayReadGitHub })
defineQueryKind({ kind: K.githubList, mayAsk: mayReadGitHub })
defineQueryKind({
  kind: K.hostMemoryBreakdown,
  mayAsk: mayUse,
  serverFields: ['roots'],
  forMachine: async (_request, { store, machineId }) => ({
    roots: await memoryBreakdownRoots(store, machineId),
  }),
})
// Only the server's inventory asks this kind, with its own all/free checkout sets.
defineQueryKind({ kind: K.hostDiskReclaimEstimate })
defineQueryKind({
  kind: K.harnessHomeInfo,
  mayAsk: async (input) => {
    if (!(await input.mayManageMachine?.(input.member, input.machineId)))
      throw new MachineQueryRefused(
        'forbidden',
        'You cannot manage harness installs on this machine.',
      )
  },
})
defineQueryKind({ kind: K.harnessChanges, mayAsk: mayUse })
defineQueryKind({ kind: K.transcriptPaths })
// Asked by `sessions.giveSecret` only, which checks the person and the session first.
defineQueryKind({ kind: K.sessionSecret })
/** Where a project named by its id is on the machine, from the stored repositories. */
async function projectOn<R extends { repoId?: RepoId | undefined }>(
  request: R,
  { store, machineId }: ForMachineContext,
): Promise<R & { projectPath?: string }> {
  const { repoId } = request
  if (repoId === undefined) return request
  const repo = (await store.repos.listRepos(machineId)).find((row) => row.repoId === repoId)
  if (!repo) throw new MachineQueryRefused('failed', 'This project is not on this machine.')
  return { ...request, projectPath: repo.path }
}

/** The skills on a machine, and in a project's checkout there. */
defineQueryKind({
  kind: K.skillsList,
  mayAsk: mayUse,
  serverFields: ['projectPath'],
  forMachine: projectOn,
})
/** The rules files in a project's checkout: what `files.read` of them takes. */
defineQueryKind({
  kind: K.projectRulesList,
  mayAsk: mayUse,
  serverFields: ['projectPath'],
  forMachine: projectOn,
})
/** What can be typed to a session's agent: where it runs and its owner's choices, from its row. */
defineQueryKind({
  kind: K.sessionCommands,
  serverFields: ['agentKind', 'cwd', 'driverId', 'skillsOff', 'skillsOnly'],
  mayAsk: async ({ request, machineId, member, store }) => {
    const row = await store.sessions.loadSession(request.sessionId)
    if (!row || row.machineId !== machineId || !isPrivateOwner(member, row.ownerUserId))
      throw new MachineQueryRefused('forbidden', 'session not found')
  },
  forMachine: async ({ sessionId }, { store, machineId }) => {
    const row = await store.sessions.loadSession(sessionId)
    const agentKind = AgentKind.safeParse(row?.agentKind)
    if (!row || row.machineId !== machineId || !row.ownerUserId || !agentKind.success)
      throw new MachineQueryRefused('forbidden', 'session not found')
    const driverId = row.boundDriverId ?? row.selectedDriverId
    return {
      sessionId,
      agentKind: agentKind.data,
      cwd: row.cwd,
      ...(driverId ? { driverId } : {}),
      ...(await skillChoicesFor(store, {
        harness: agentKind.data,
        ownerUserId: row.ownerUserId,
        ...(row.issueId ? { issueId: row.issueId } : {}),
        cwd: row.cwd,
        machineId,
      })),
    }
  },
})
defineQueryKind({ kind: K.skillsSearch, mayAsk: mayUse })
/** It reads a repository with the machine's own git sign-in, so it takes who may add skills. */
defineQueryKind({
  kind: K.skillsPreview,
  mayAsk: async (input) => {
    if (!(await input.mayManageMachine?.(input.member, input.machineId)))
      throw new MachineQueryRefused('forbidden', 'You cannot add skills on this machine.')
  },
  serverFields: ['projectPath'],
  forMachine: projectOn,
})
