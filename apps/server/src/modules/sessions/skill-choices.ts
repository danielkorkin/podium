import {
  type AgentKind,
  HarnessAgent,
  type IssueId,
  type MachineId,
  skillsForStart,
  type UserId,
} from '@podium/model'
import type { SessionPosture } from '@podium/protocol'
import type { SessionStore } from '../../store'

/**
 * The skill choices of a session's owner now, as a start gets them: the names switched off for
 * this agent program in this project, and those its profile keeps. Empty when nothing is set.
 */
export async function skillChoicesFor(
  store: Pick<SessionStore, 'settings' | 'issues' | 'repos'>,
  session: {
    harness: AgentKind
    ownerUserId: UserId
    /** Its issue names the project; without one, the folder it runs in does. */
    issueId?: IssueId
    cwd: string
    machineId: MachineId
  },
): Promise<Pick<SessionPosture, 'skillsOff' | 'skillsOnly'>> {
  const harness = HarnessAgent.safeParse(session.harness)
  if (!harness.success) return {}
  const { skills } = await store.settings.getSettingsFor(session.ownerUserId)
  // Most people set nothing: nothing else is read for them.
  if (skills.projects.length === 0 && skills.defaultProfileId === '') return {}
  const issue = session.issueId ? await store.issues.getIssue(session.issueId) : null
  const repoId =
    issue?.repoId ??
    (await store.repos.repoIdResolver())(session.cwd, session.machineId) ??
    undefined
  const { off, only } = skillsForStart(skills, { harness: harness.data, repoId })
  return {
    ...(off.length > 0 ? { skillsOff: off } : {}),
    ...(only ? { skillsOnly: only } : {}),
  }
}
