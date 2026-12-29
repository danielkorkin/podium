import { AUTO, issueAgentKind, issueAgentLabel } from '@podium/client-core/agent-models'
import { agentMachineStatus } from '@podium/client-core/values'
import type { SessionModel } from '@podium/client-graph/models'
import { cursorEffortVariant, isCursorHarness } from '@podium/harness/browser'
import { X } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { JSX } from 'react'
import { useState } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { CapabilityAgentItem } from '@/lib/agent-capability'
import { ISSUE_AGENT_KINDS, type IssueAgentKind, issueAgentIcon } from '@/lib/issue-agents'
import { EffortPicker, ModelPicker, PickerTrigger } from '@/lib/ModelEffortPicker'
import { canConfigureModel, readoutEffort, readoutModel } from '@/lib/session-model'
import { useHarnessDescriptors } from '@/lib/use-harness-descriptors'
import { useModelCatalog } from '@/lib/use-model-catalog'
import { SessionModelChip } from './SessionModelChip'
import type { AgentSwitch } from './use-agent-switch'

/**
 * WHAT THE NEXT MESSAGE GOES TO: AGENT · MODEL · EFFORT (POD-127).
 *
 * The agent menu lists the agents of the session's machine, each with why it cannot be picked. A
 * pick arms the next message (`useAgentSwitch`): the menus then show the choice until it is sent
 * or undone. A model the running agent can change by itself keeps the model chip's own menus and
 * its immediate change (`session.configure`); any other model is a choice for the next message.
 */
export const SessionSwitchControls = observer(function SessionSwitchControls({
  session,
  change,
}: {
  session: SessionModel
  change: AgentSwitch
}): JSX.Element | null {
  const catalog = useModelCatalog(session.machineId)
  const own = issueAgentKind(session.agentKind)
  if (!own) return null
  const { armed, busy } = change
  const agentKind = issueAgentKind(armed?.agentKind) ?? own
  const models = catalog[agentKind]
  const changesItself = canConfigureModel(session) === 'yes' && session.status === 'live'
  const model = armed ? (armed.model ?? AUTO) : (readoutModel(session) ?? AUTO)
  const effort = armed ? (armed.effort ?? AUTO) : (readoutEffort(session) ?? AUTO)
  const arm = (next: { model?: string; effort?: string }): void => {
    const picked = { model, effort, ...next }
    // Auto is no choice: the agent then uses its own default.
    const chosen = {
      ...(picked.model !== AUTO ? { model: picked.model } : {}),
      ...(picked.effort !== AUTO ? { effort: picked.effort } : {}),
    }
    change.arm(
      agentKind === own && Object.keys(chosen).length === 0 ? null : { agentKind, ...chosen },
    )
  }
  return (
    <span
      className="inline-flex min-w-0 max-w-full items-center gap-0.5"
      data-testid="session-switch"
      data-armed={armed ? 'true' : undefined}
      aria-busy={busy}
    >
      <AgentMenu
        session={session}
        own={own}
        value={agentKind}
        disabled={busy}
        onPick={(next) => change.arm(next === own ? null : { agentKind: next })}
      />
      {armed === null && changesItself ? (
        <SessionModelChip session={session} />
      ) : (
        <span
          className="model-token inline-flex min-w-0 items-center gap-0.5"
          data-testid="session-model"
          data-configurable="next-message"
          // PROVENANCE (POD-413): a model not yet seen in the transcript is provisional.
          data-provenance={!armed && session.observedModel ? 'observed' : 'requested'}
        >
          <ModelPicker
            variant="selector"
            agentKind={agentKind}
            machineId={session.machineId}
            value={model}
            disabled={busy}
            help="Choose a model for your next message. The agent restarts with it and keeps this conversation."
            onChange={(next) => {
              // An effort is a level of its model: another model starts at its own default.
              if (next !== model) arm({ model: next, effort: AUTO })
            }}
          />
          <EffortPicker
            variant="selector"
            className="shrink-0"
            agentKind={agentKind}
            machineId={session.machineId}
            model={model}
            value={effort}
            disabled={busy}
            onChange={(next) => {
              if (next === effort) return
              // Cursor's effort is part of its model's name.
              const variant = isCursorHarness(agentKind)
                ? cursorEffortVariant(models ?? [], model, next)
                : undefined
              arm(variant ? { model: variant, effort: next } : { effort: next })
            }}
          />
        </span>
      )}
    </span>
  )
})

const AgentMenu = observer(function AgentMenu({
  session,
  own,
  value,
  disabled,
  onPick,
}: {
  session: SessionModel
  own: IssueAgentKind
  value: IssueAgentKind
  disabled: boolean
  onPick: (kind: IssueAgentKind) => void
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const { served } = useHarnessDescriptors(session.machineId)
  const machine = session.homeMachine
  const label = issueAgentLabel(value, served)
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        render={
          <PickerTrigger
            variant="selector"
            icon={issueAgentIcon(value, 13, served)}
            label={label}
            help={
              value === own
                ? `${label} runs this conversation. Choose another agent to go on with it from your next message.`
                : `Your next message goes to ${label}.`
            }
            aria-label="Agent"
            disabled={disabled}
            className="shrink-0"
          />
        }
      />
      {open && (
        <DropdownMenuContent align="start" className="w-56">
          {ISSUE_AGENT_KINDS.map((kind) => {
            const name = issueAgentLabel(kind, served)
            return (
              <CapabilityAgentItem
                key={kind}
                icon={issueAgentIcon(kind, 14, served)}
                label={name}
                status={
                  machine ? agentMachineStatus(machine, kind, name) : { hidden: kind !== own }
                }
                selected={kind === value}
                onSelect={() => onPick(kind)}
              />
            )
          })}
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  )
})

/** The line above the field: where the next message goes, and how a change is getting on. */
export function AgentSwitchNoticeLine({
  change,
}: {
  change: Pick<AgentSwitch, 'notice' | 'act'>
}): JSX.Element | null {
  const { notice } = change
  if (!notice) return null
  const label = { undo: 'Undo', cancel: 'Cancel', open: 'Open' } as const
  return (
    <div className="composer-notices">
      <div
        className={`composer-notice composer-notice--switch${
          notice.kind === 'failed' ? ' composer-notice--error' : ''
        }`}
        data-notice={`agent-${notice.kind}`}
        role={notice.kind === 'failed' ? 'alert' : 'status'}
      >
        <p>
          <strong>{notice.title}</strong> <span>{notice.detail}</span>
        </p>
        {notice.action && (
          <button type="button" data-pressable onClick={change.act}>
            {label[notice.action]}
            {notice.action !== 'open' && <X size={11} aria-hidden="true" />}
          </button>
        )}
      </div>
    </div>
  )
}
