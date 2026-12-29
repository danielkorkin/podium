import {
  AUTO,
  effortLabel,
  issueAgentKind,
  issueAgentLabel,
  modelName,
} from '@podium/client-core/agent-models'
import { useHarnessDescriptors, useModelCatalog } from '@podium/client-core/react'
import type { SessionView } from '@podium/client-core/session-values'
import { readoutEffort, readoutModel } from '@podium/client-core/values'
import { here } from '@podium/client-graph/lookup'
import type { SessionModel } from '@podium/client-graph/models'
import { observer } from 'mobx-react-lite'
import { StyleSheet, Text } from 'react-native'
import type { MobileTrpc } from '../client/trpc'
import { sessionChoiceFacts } from '../lib/session-choice'
import type { AgentSwitch } from '../lib/use-agent-switch'
import { color, font, leading, sans, space } from '../theme/theme'
import { useLiveInk } from '../theme/use-live-ink'
import { Icon } from './Icon'
import { ChevronsPicker } from './icons'
import { PressableScale } from './PressableScale'

/**
 * What the next message goes to: the session's model and effort, or the agent and model picked for
 * it. With `onPress` it opens the sheet that picks them (POD-137); without, it only informs.
 */
export const ComposerModelLabel = observer(function ComposerModelLabel({
  session,
  change,
  onPress,
}: {
  session: SessionModel | undefined
  change?: Pick<AgentSwitch, 'armed' | 'busy'>
  onPress?: () => void
}) {
  // Runtime-requested model and effort are on the resident row, not declared
  // SessionModel fields. Use the same row as the deck and detail readouts.
  const view = session ? (here(session.row) as unknown as SessionView | undefined) : undefined
  const agentKind = issueAgentKind(view?.agentKind)
  const catalog = useModelCatalog(view?.machineId ?? undefined)
  const { served } = useHarnessDescriptors<MobileTrpc>(view?.machineId ?? undefined)
  const ink = useLiveInk(color.textDim)
  // While my rules choose, the row's agent and model are only the default (POD-64).
  if (!view || !agentKind || session?.choosingAgent) return null

  const armed = change?.armed
  const shownKind = issueAgentKind(armed?.agentKind) ?? agentKind
  // A control shows what it holds; a readout shows what the session last reported.
  const held = onPress
    ? sessionChoiceFacts(view, agentKind, session?.configureChange).current
    : undefined
  const raw = armed ? armed.model : held ? held.model : readoutModel(view)
  const rawEffort = armed ? armed.effort : held ? held.effort : readoutEffort(view)
  const words = [
    raw && !(onPress && raw === AUTO)
      ? modelName(shownKind, raw, catalog[shownKind], served)
      : undefined,
    rawEffort && rawEffort !== AUTO ? effortLabel(shownKind, rawEffort) : undefined,
  ].filter(Boolean)
  const agent = issueAgentLabel(shownKind, served)
  // The agent is named where it is not the one this chat is with, or where nothing else is known.
  if (onPress && (shownKind !== agentKind || words.length === 0)) words.unshift(agent)
  if (words.length === 0) return null
  const text = words.join(' · ')

  if (!onPress)
    return (
      <Text
        accessible
        accessibilityRole="text"
        accessibilityLabel={`Model and effort: ${text}`}
        testID="session-model"
        allowFontScaling
        maxFontSizeMultiplier={2}
        numberOfLines={2}
        ellipsizeMode="tail"
        style={[styles.label, { color: ink }]}
      >
        {text}
      </Text>
    )
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`Agent and model: ${words.includes(agent) ? text : `${agent} · ${text}`}`}
      accessibilityHint="Choose another agent or model"
      testID="session-model"
      disabled={change?.busy === true}
      onPress={onPress}
      style={({ pressed }) => [
        styles.control,
        pressed && styles.pressed,
        change?.busy && styles.busy,
      ]}
    >
      <Text
        allowFontScaling
        maxFontSizeMultiplier={2}
        numberOfLines={2}
        ellipsizeMode="tail"
        style={[styles.label, { color: ink }, armed && styles.armed]}
      >
        {text}
      </Text>
      <Icon as={ChevronsPicker} size={10} color={armed ? color.accentTint : color.textFaint} />
    </PressableScale>
  )
})

const styles = StyleSheet.create({
  control: {
    minHeight: 44,
    minWidth: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  pressed: { opacity: 0.55 },
  busy: { opacity: 0.5 },
  armed: { color: color.accentTint },
  label: {
    ...sans(400),
    flexShrink: 1,
    minWidth: 0,
    fontSize: font.tiny,
    lineHeight: leading(font.tiny),
  },
})
