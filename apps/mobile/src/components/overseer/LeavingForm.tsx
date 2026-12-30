/** LEAVING, on the phone (POD-166): what the person says and changes for this time only, then away
 *  mode goes on in the same edit. The lasting choices are in the desktop's Settings. */
import type { SessionView } from '@podium/client-core/session-values'
import { sessionTitle } from '@podium/client-core/values'
import {
  ACCEPT_HARD_TO_UNDO,
  ALWAYS_WAITS,
  AWAY_CHOICE_LABEL,
  AWAY_KIND_COPY,
  onlyInSessionLine,
  PROMPT_KIND_LABEL,
} from '@podium/client-graph/overseer-copy'
import type { LeavingDraft, OverseerScreen } from '@podium/client-graph/overseer-screen'
import {
  AWAY_CHOICES,
  AWAY_PROMPT_KINDS,
  type AwayPromptKind,
  MAX_AWAY_INSTRUCTIONS,
} from '@podium/model/browser'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { color, grid } from '../../theme/theme'
import { ActionSheet, type SheetAction } from '../ActionSheet'
import { Icon } from '../Icon'
import { InsetGroup, insetRow } from '../InsetGroup'
import { ChevronRight } from '../icons'
import { PressableScale } from '../PressableScale'
import { MainButton, Problem, words } from './parts'

const NO_END = 'When I’m back'

/** The next 24 full hours, as the clock shows them. */
export function endTimes(nowMs: number): { time: string; tomorrow: boolean }[] {
  const now = new Date(nowMs)
  return Array.from({ length: 24 }, (_, index) => {
    const at = new Date(nowMs)
    at.setHours(now.getHours() + index + 1, 0, 0, 0)
    return {
      time: `${String(at.getHours()).padStart(2, '0')}:00`,
      tomorrow: at.getDate() !== now.getDate(),
    }
  })
}

type Choosing =
  | { readonly kind: AwayPromptKind }
  | { readonly times: ReturnType<typeof endTimes> }
  | null

export const LeavingForm = observer(function LeavingForm({
  screen,
  draft,
  onSession,
}: {
  screen: OverseerScreen
  draft: LeavingDraft
  onSession: (sessionId: string) => void
}) {
  const [choosing, setChoosing] = useState<Choosing>(null)
  const busy = screen.pending === 'away'
  return (
    <>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={[words.lead, styles.lead]}>
          The Overseer keeps your agents working and writes down what it does. What you choose here
          holds for this time only.
        </Text>
        {/* What stays held the whole time away. Its session opens over this form, which stays. */}
        {screen.onlyInSession.length > 0 ? (
          <InsetGroup header={onlyInSessionLine(screen.onlyInSession.length)}>
            {screen.onlyInSession.map((ask) => (
              <ChoiceRow
                key={ask.id}
                label={sessionTitle(screen.sessionOf(ask) as unknown as SessionView)}
                value={PROMPT_KIND_LABEL[ask.kind]}
                onPress={() => onSession(ask.sessionId)}
              />
            ))}
          </InsetGroup>
        ) : null}
        <InsetGroup header="Anything for this time?">
          <TextInput
            accessibilityLabel="Anything for this time?"
            placeholder="What matters most, and what to leave alone"
            placeholderTextColor={color.textFaint}
            multiline
            maxLength={MAX_AWAY_INSTRUCTIONS}
            value={draft.instructions}
            onChangeText={(text) => draft.setInstructions(text)}
            style={[words.input, styles.instructions]}
          />
        </InsetGroup>
        <InsetGroup
          header="When an agent asks"
          footer={
            draft.policy.hardToUndo === 'accept'
              ? `${ACCEPT_HARD_TO_UNDO} ${ALWAYS_WAITS}`
              : ALWAYS_WAITS
          }
        >
          {AWAY_PROMPT_KINDS.map((kind) => (
            <ChoiceRow
              key={kind}
              label={AWAY_KIND_COPY[kind].label}
              value={AWAY_CHOICE_LABEL[draft.policy[kind]]}
              onPress={() => setChoosing({ kind })}
            />
          ))}
        </InsetGroup>
        <InsetGroup>
          <ChoiceRow
            label="End away mode"
            value={draft.until === '' ? NO_END : `At ${draft.until}`}
            onPress={() => setChoosing({ times: endTimes(Date.now()) })}
          />
        </InsetGroup>
        <View style={styles.actions}>
          {screen.problem?.about === 'away' ? <Problem message={screen.problem.message} /> : null}
          <MainButton
            label={busy ? 'Leaving…' : 'Leave now'}
            disabled={busy}
            onPress={() => void screen.leave()}
          />
          <Text style={[words.quiet, styles.centred]}>
            Your phone hears from it only when work is blocked on you.
          </Text>
        </View>
      </ScrollView>
      <ActionSheet
        visible={choosing !== null}
        {...sheetOf(choosing, draft)}
        onClose={() => setChoosing(null)}
      />
    </>
  )
})

function sheetOf(
  choosing: Choosing,
  draft: LeavingDraft,
): { title?: string; subtitle?: string; actions: SheetAction[] } {
  if (choosing === null) return { actions: [] }
  if ('times' in choosing)
    return {
      title: 'End away mode',
      actions: [
        { label: NO_END, selected: draft.until === '', onPress: () => draft.setUntil('') },
        ...choosing.times.map(({ time, tomorrow }) => ({
          label: time,
          ...(tomorrow ? { meta: 'tomorrow' } : {}),
          selected: draft.until === time,
          onPress: () => draft.setUntil(time),
        })),
      ],
    }
  const { kind } = choosing
  return {
    title: AWAY_KIND_COPY[kind].label,
    subtitle: AWAY_KIND_COPY[kind].description,
    actions: AWAY_CHOICES.map((choice) => ({
      label: AWAY_CHOICE_LABEL[choice],
      selected: draft.policy[kind] === choice,
      onPress: () => draft.choose(kind, choice),
    })),
  }
}

function ChoiceRow({
  label,
  value,
  onPress,
}: {
  label: string
  value: string
  onPress: () => void
}) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value}`}
      scaleTo={1}
      onPress={onPress}
      style={({ pressed }) => [insetRow.row, pressed && insetRow.pressed]}
    >
      <Text style={[insetRow.label, styles.label]}>{label}</Text>
      <Text style={insetRow.value}>{value}</Text>
      <Icon as={ChevronRight} size={14} color={color.textFaint} />
    </PressableScale>
  )
}

const styles = StyleSheet.create({
  content: { padding: grid(4), paddingBottom: grid(10), gap: grid(5) },
  lead: { paddingHorizontal: grid(3) },
  instructions: { minHeight: 88, padding: grid(3), textAlignVertical: 'top' },
  label: { flex: 1 },
  actions: { gap: grid(3) },
  centred: { textAlign: 'center' },
})
