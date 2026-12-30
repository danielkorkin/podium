/** WHAT WAITS FOR THE PERSON on the Overseer's screen (POD-166): blocked in gold, held in grey. An
 *  answer is picked or written, then sent: one tap never decides. Away mode stays as it is. */
import type { OverseerEntryModel } from '@podium/client-graph/models'
import { overseerClock } from '@podium/client-graph/overseer-copy'
import type { OverseerScreen } from '@podium/client-graph/overseer-screen'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { StyleSheet, Text, TextInput, View } from 'react-native'
import { color, font, leading, radius, sans, space } from '../../theme/theme'
import { Icon } from '../Icon'
import { ChevronDown, ChevronRight } from '../icons'
import { PressableScale } from '../PressableScale'
import { MainButton, Problem, QuietLink, words } from './parts'

export interface OverseerActions {
  openSession(sessionId: string): void
  openIssue(issueId: string): void
}

export const WaitingItems = observer(function WaitingItems({
  screen,
  actions,
  onFocused,
}: {
  screen: OverseerScreen
  actions: OverseerActions
  /** Where the item the screen was opened at starts, in this list. */
  onFocused?: (y: number) => void
}) {
  return (
    <View style={styles.list}>
      {screen.waiting.map((entry) => (
        <View
          key={entry.id}
          onLayout={
            entry.entryId === screen.focusedId
              ? ({ nativeEvent }) => onFocused?.(nativeEvent.layout.y)
              : undefined
          }
        >
          <WaitingItem screen={screen} entry={entry} actions={actions} />
        </View>
      ))}
    </View>
  )
})

const WaitingItem = observer(function WaitingItem({
  screen,
  entry,
  actions,
}: {
  screen: OverseerScreen
  entry: OverseerEntryModel
  actions: OverseerActions
}) {
  const [picked, setPicked] = useState<string | null>(null)
  const [text, setText] = useState('')
  // Taken by the server; the item leaves with the next sync.
  const [sent, setSent] = useState(false)
  const open = screen.openItemId === entry.entryId
  const blocked = entry.kind === 'blocked'
  const options = entry.options ?? []
  const answer = text.trim() || picked
  const { issueId, sessionId } = entry
  const send = async () => {
    if (answer && (await screen.answer(entry, answer))) setSent(true)
  }
  return (
    <View
      style={[styles.card, blocked && styles.blocked]}
      testID={`overseer-item-${entry.entryId}`}
    >
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={`${blocked ? 'Blocked on you' : 'Held for you'}: ${entry.body}`}
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        scaleTo={1}
        onPress={() => screen.toggleItem(entry.entryId)}
        style={styles.head}
      >
        <View style={styles.kind}>
          <View style={[styles.dot, blocked && styles.dotBlocked]} />
          <Text style={[styles.kindText, blocked && styles.kindBlocked]}>
            {blocked ? `Blocked on you since ${overseerClock(entry.createdAt)}` : 'Held for you'}
          </Text>
          <Icon as={open ? ChevronDown : ChevronRight} size={14} color={color.textFaint} />
        </View>
        <Text style={styles.title}>{entry.body}</Text>
      </PressableScale>
      {open ? (
        <View style={styles.body}>
          {entry.why ? <Text style={styles.why}>{entry.why}</Text> : null}
          {entry.needs ? <Text style={styles.why}>{entry.needs}</Text> : null}
          {entry.onlyInSession ? null : sent ? (
            <Text style={words.quiet} accessibilityLiveRegion="polite">
              Answer sent.
            </Text>
          ) : (
            <>
              {options.length > 0 ? (
                <View accessibilityRole="radiogroup" style={styles.options}>
                  {options.map((option) => {
                    const on = picked === option
                    return (
                      <PressableScale
                        key={option}
                        accessibilityRole="radio"
                        accessibilityLabel={option}
                        accessibilityState={{ checked: on }}
                        aria-checked={on}
                        scaleTo={0.99}
                        onPress={() => {
                          setPicked(option)
                          setText('')
                        }}
                        style={[styles.option, on && styles.optionOn]}
                      >
                        <View style={[styles.radio, on && styles.radioOn]}>
                          {on ? <View style={styles.radioDot} /> : null}
                        </View>
                        <Text style={styles.optionText}>{option}</Text>
                      </PressableScale>
                    )
                  })}
                </View>
              ) : null}
              <TextInput
                accessibilityLabel="Your answer"
                placeholder={options.length > 0 ? 'Or answer in your own words' : 'Your answer'}
                placeholderTextColor={color.textFaint}
                multiline
                value={text}
                onChangeText={(next) => {
                  setText(next)
                  if (next.trim() !== '') setPicked(null)
                }}
                style={[words.input, styles.input]}
              />
              {screen.problem?.about === entry.entryId ? (
                <Problem message={screen.problem.message} />
              ) : null}
              <MainButton
                label={screen.pending === entry.entryId ? 'Sending…' : 'Send answer'}
                filled={blocked}
                disabled={!answer || screen.pending !== null}
                onPress={() => void send()}
              />
              {screen.away ? <Text style={styles.stays}>Away mode stays on.</Text> : null}
            </>
          )}
          {issueId !== undefined && !entry.onlyInSession ? (
            <QuietLink label="Open task" onPress={() => actions.openIssue(issueId)} />
          ) : sessionId !== undefined ? (
            <QuietLink label="Open session" onPress={() => actions.openSession(sessionId)} />
          ) : null}
        </View>
      ) : null}
    </View>
  )
})

const styles = StyleSheet.create({
  list: { gap: space.sm },
  card: {
    borderRadius: radius.xl,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: color.groupedCard,
  },
  blocked: { borderColor: color.needsYouBorder },
  head: { padding: space.md, gap: 6 },
  kind: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dot: { width: 7, height: 7, borderRadius: 4, borderWidth: 1.5, borderColor: color.textFaint },
  dotBlocked: { borderColor: color.needsYou, backgroundColor: color.needsYou },
  kindText: { ...sans(500), flex: 1, color: color.textDim, fontSize: font.tiny },
  kindBlocked: { color: color.needsYouText },
  title: { ...sans(600), color: color.text, fontSize: font.body, lineHeight: leading(font.body) },
  body: { paddingHorizontal: space.md, paddingBottom: space.md, gap: space.md },
  why: {
    ...sans(400),
    color: color.textDim,
    fontSize: font.small,
    lineHeight: leading(font.small),
  },
  options: { gap: space.sm },
  option: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: color.quaternaryFill,
  },
  optionOn: { borderColor: color.accentBorder },
  optionText: {
    ...sans(500),
    flex: 1,
    color: color.text,
    fontSize: font.small,
    lineHeight: leading(font.small),
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: color.textFaint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOn: { borderColor: color.accentTint },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: color.accentTint },
  input: {
    minHeight: 48,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: color.quaternaryFill,
  },
  stays: { ...words.quiet, textAlign: 'center' },
})
