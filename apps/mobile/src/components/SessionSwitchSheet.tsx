import {
  AUTO,
  effortLabel,
  effortOptionsForModel,
  ISSUE_AGENT_KINDS,
  issueAgentKind,
  issueAgentLabel,
  modelName,
  modelOptions,
} from '@podium/client-core/agent-models'
import { useCommands, useHarnessDescriptors, useModelCatalog } from '@podium/client-core/react'
import type { SessionView } from '@podium/client-core/session-values'
import { agentMachineStatus } from '@podium/client-core/values'
import { here } from '@podium/client-graph/lookup'
import type { SessionModel } from '@podium/client-graph/models'
import { asSessionId } from '@podium/model'
import { observer } from 'mobx-react-lite'
import { useCallback, useState } from 'react'
import { StyleSheet } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { MobileTrpc } from '../client/trpc'
import {
  choiceOutcome,
  pickEffort,
  pickModel,
  type SessionChoice,
  type SessionChoiceFacts,
  sessionChoiceFacts,
} from '../lib/session-choice'
import type { AgentSwitch } from '../lib/use-agent-switch'
import { space } from '../theme/theme'
import { BottomSheet } from './BottomSheet'
import type { ComposeMenuItem } from './compose/ComposeMenu'
import { FormSheetBar } from './compose/FormSheetBar'
import { InsetGroup } from './InsetGroup'
import { PickerRow } from './PickerRow'

/**
 * AGENT · MODEL · EFFORT OF A RUNNING CONVERSATION, on the phone (POD-137). Mount it to open it;
 * it asks to be unmounted once it has slid away. Done keeps the choice for the next message, or
 * changes the model at once where the running agent can; Cancel changes nothing.
 */
export const SessionSwitchSheet = observer(function SessionSwitchSheet({
  session,
  change,
  onClosed,
}: {
  session: SessionModel
  change: Pick<AgentSwitch, 'armed' | 'arm' | 'busy'>
  onClosed: () => void
}) {
  const insets = useSafeAreaInsets()
  const { configure } = useCommands<MobileTrpc>().sessions
  const catalog = useModelCatalog(session.machineId ?? undefined)
  const { served } = useHarnessDescriptors<MobileTrpc>(session.machineId ?? undefined)
  const [open, setOpen] = useState(true)
  const close = useCallback(() => setOpen(false), [])
  const [picked, setPicked] = useState<SessionChoice | null>(() => {
    const kind = issueAgentKind(change.armed?.agentKind)
    return kind
      ? {
          agentKind: kind,
          model: change.armed?.model ?? AUTO,
          effort: change.armed?.effort ?? AUTO,
        }
      : null
  })
  const own = issueAgentKind(session.agentKind)
  // The row holds what was asked for at runtime, as in `ComposerModelLabel`.
  const view = here(session.row) as unknown as SessionView | undefined
  if (!own || !view) return null

  const facts = sessionChoiceFacts(view, own, session.configureChange)
  const choice = picked ?? facts.current
  const { agentKind, model, effort } = choice
  const models = catalog[agentKind]
  const machine = session.homeMachine
  const settling = facts.changesItself && session.configureChange?.inFlight === true
  // The running agent is still taking the last change; another agent can be picked meanwhile.
  const waits = agentKind === own && settling
  const outcome = choiceOutcome(choice, facts)

  const agents: ComposeMenuItem[] = ISSUE_AGENT_KINDS.flatMap((kind) => {
    const name = issueAgentLabel(kind, served)
    const status = machine ? agentMachineStatus(machine, kind, name) : { hidden: kind !== own }
    if (status.hidden && kind !== own) return []
    const why = kind === own ? undefined : (status.reason ?? status.warning)
    return [
      {
        id: kind,
        label: name,
        ...(why ? { subtitle: why } : {}),
        selected: kind === agentKind,
        disabled: kind !== own && status.reason !== undefined,
        onPress: () =>
          setPicked(kind === own ? null : { agentKind: kind, model: AUTO, effort: AUTO }),
      },
    ]
  })
  const modelItems = modelOptions(agentKind, models, served).map((option) => ({
    id: option.value,
    label: option.label,
    selected: option.value === model,
    onPress: () => setPicked(pickModel(choice, option.value, facts, models)),
  }))
  const effortItems =
    agentKind === own && !facts.changesEffort
      ? []
      : effortOptionsForModel(agentKind, model, models, served).map((option) => ({
          id: option.value,
          label: option.label,
          selected: option.value === effort,
          onPress: () => setPicked(pickEffort(choice, option.value, models)),
        }))

  const confirm = () => {
    if (outcome.kind === 'configure') {
      change.arm(null)
      // Its progress and its refusal show with the session's other commands, above the chat.
      void configure(asSessionId(session.id), outcome.patch).catch(() => {})
    } else change.arm(outcome.kind === 'arm' ? outcome.choice : null)
    close()
  }

  return (
    <BottomSheet
      visible={open}
      onClose={onClosed}
      testID="session-switch"
      grouped
      scrollable
      contentStyle={[styles.body, { paddingBottom: insets.bottom > 0 ? space.sm : space.lg }]}
      head={
        <FormSheetBar
          title="Switch"
          onCancel={close}
          confirmLabel="Done"
          canConfirm={!change.busy && !waits}
          onConfirm={confirm}
        />
      }
    >
      <InsetGroup
        footer={
          change.busy
            ? 'A change is already on its way.'
            : waits
              ? 'Wait for your last change to finish before choosing again.'
              : consequence(outcome.kind, choice, facts, (kind) => issueAgentLabel(kind, served))
        }
      >
        <PickerRow
          label="Agent"
          value={issueAgentLabel(agentKind, served)}
          agent={agentKind}
          items={change.busy ? [] : agents}
        />
        <PickerRow
          label="Model"
          value={modelName(agentKind, model, models, served)}
          items={change.busy || waits ? [] : modelItems}
        />
        <PickerRow
          label="Effort"
          value={effortLabel(agentKind, effort)}
          items={change.busy || waits ? [] : effortItems}
        />
      </InsetGroup>
    </BottomSheet>
  )
})

/** What Done will do, before it is pressed. */
function consequence(
  outcome: 'none' | 'configure' | 'arm',
  choice: SessionChoice,
  facts: SessionChoiceFacts,
  nameOf: (kind: string) => string,
): string {
  const own = nameOf(facts.current.agentKind)
  if (outcome === 'configure') return `${own} changes without a restart.`
  if (outcome === 'none')
    return facts.changesItself
      ? 'Another agent takes over with your next message.'
      : 'A change is made with your next message.'
  return choice.agentKind === facts.current.agentKind
    ? `${own} restarts with your next message and keeps this conversation.`
    : `${nameOf(choice.agentKind)} gets your next message, with the latest messages as context. ${own} stops.`
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: space.lg },
})
