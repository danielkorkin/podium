import type { SessionModel } from '@podium/client-graph/models'
import { ContextUsageIndicator } from './ContextUsageIndicator'
import { SessionModelChip } from './SessionModelChip'
import { SessionPlanControl } from './SessionPlanControl'
import { SessionModeChip } from './SessionPosture'
import { SessionSwitchControls } from './SessionSwitchControls'
import type { AgentSwitch } from './use-agent-switch'

/** One slot in both composer layouts. Context support is independent of the
 * model chip's picker/readout availability. */
export function SessionComposerControls({
  session,
  active = true,
  change,
}: {
  session: SessionModel | undefined
  active?: boolean
  /** Where the next message can go to another agent or model (POD-127). */
  change?: AgentSwitch
}) {
  return (
    <span className="flex min-w-0 flex-wrap items-center" data-testid="session-composer-controls">
      {session && change && session.agentKind !== 'shell' ? (
        <SessionSwitchControls session={session} change={change} />
      ) : (
        <SessionModelChip session={session} />
      )}
      {session && <SessionPlanControl session={session} />}
      <ContextUsageIndicator session={session} active={active} />
      <SessionModeChip session={session} />
    </span>
  )
}
