import { asSessionId } from '@podium/model'
import { useLocalSearchParams } from 'expo-router'
import { type ReactNode, useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { useMobilePool } from '../client/mobile-pool'
import { useHeld } from '../client/undo-hold'
import { Bell, GitMerge, Key, Mic, Plus, Search, SquareTerminal, X } from '../components/icons'
import {
  AppText,
  Button,
  DecisionBlock,
  EmptyState,
  FailedState,
  ListGroup,
  ListRow,
  LoadingRows,
  Menu,
  type NeedsYouItem,
  NeedsYouPanel,
  OfflineNotice,
  type ProgressPart,
  ROW_INSET,
  RoundButton,
  ScreenBody,
  SectionProgress,
  SectionTitle,
  Sheet,
  Surface,
  SwitchRow,
  TaskRow,
  TaskSquare,
  type TaskState,
  UndoBar,
} from '../components/kit'
import { Screen } from '../components/Screen'
import { useContentBottomInset } from '../hooks/useContentBottomInset'
import { type HeldSend, UNDO_HOLD_MS, undoBarFor } from '../lib/undo-hold'
import { haptic } from '../theme/haptics'
import { color, space } from '../theme/theme'
import { type TextVariant, textVariant } from '../theme/type'

/**
 * THE GALLERY: every shared component in every state, in development builds. Settings, then
 * Gallery, or `/settings/gallery?part=decision` for one part. Check a change here in light, dark,
 * Increase Contrast and the largest text before using it on a screen.
 */
export function GalleryScreen() {
  const { part } = useLocalSearchParams<{ part?: string }>()
  const bottom = useContentBottomInset()
  const shown = Object.entries(PARTS).filter(([key]) => !part || key === part)
  return (
    <Screen title="Gallery" underHeader>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: bottom }}
      >
        <ScreenBody>
          {shown.map(([key, [title, Part]]) => (
            <View key={key} style={styles.part}>
              <SectionTitle title={title} />
              <Part />
            </View>
          ))}
        </ScreenBody>
      </ScrollView>
    </Screen>
  )
}

const nothing = () => {}
const STATES: readonly TaskState[] = ['needsYou', 'working', 'stopped', 'done', 'idle']

const NEEDS: readonly NeedsYouItem[] = [
  {
    key: '1',
    id: 'AUR-1',
    task: 'Rewrite the sync engine',
    question: 'Keep the edit when a note was deleted on another device?',
    reason: 'answer',
    waited: '49 min',
  },
  {
    key: '2',
    id: 'AUR-9',
    task: 'Dark mode',
    question: 'Dark mode is ready to merge.',
    reason: 'review',
    waited: '22 min',
  },
  {
    key: '3',
    id: 'AUR-12',
    task: 'Offline search',
    question: 'Approve the plan for offline search?',
    reason: 'approve',
    waited: '8 min',
  },
  {
    key: '4',
    id: 'AUR-15',
    task: 'Export to PDF',
    question: 'Which paper size should be the default?',
    reason: 'answer',
    waited: '2 min',
  },
]

const held = (state: HeldSend['state'], extra: Partial<HeldSend> = {}): HeldSend => ({
  owner: '',
  id: state,
  kind: 'answer',
  subject: '',
  payload: null,
  message: 'Answer: Keep the edit',
  sendAt: 0,
  holdMs: UNDO_HOLD_MS,
  final: false,
  attempted: false,
  late: false,
  state,
  ...extra,
})

const PARTS: Readonly<Record<string, readonly [string, () => ReactNode]>> = {
  text: ['Text', TextPart],
  colors: ['Colors', ColorsPart],
  squares: ['Task square', SquaresPart],
  needs: ['Needs you', () => <NeedsYouPanel items={NEEDS} onOpen={nothing} />],
  tasks: ['Task rows', TasksPart],
  decision: ['Decision', DecisionPart],
  buttons: ['Buttons', ButtonsPart],
  lists: ['Lists', ListsPart],
  progress: ['Progress', ProgressPartView],
  menus: ['Menu and sheet', MenusPart],
  undo: ['Undo bar', UndoPart],
  hold: ['Undo hold, live', HoldPart],
  states: ['Offline, empty, failed, loading', StatesPart],
  haptics: ['Haptics', HapticsPart],
}

function TextPart() {
  return (
    <Surface style={styles.pad}>
      {(Object.keys(textVariant) as TextVariant[]).map((variant) => (
        <AppText key={variant} variant={variant}>
          {variant}
        </AppText>
      ))}
      <AppText variant="callout" tone="dim">
        The second text color
      </AppText>
      <AppText variant="footnote" tone="gold" strong>
        Needs you
      </AppText>
      <AppText variant="footnote" tone="blue" strong>
        Working
      </AppText>
      <AppText variant="footnote" tone="red" strong>
        Stopped
      </AppText>
    </Surface>
  )
}

function ColorsPart() {
  const names = [
    'bg',
    'card',
    'raised',
    'code',
    'border',
    'accent',
    'needsYouBg',
    'working',
    'workingBg',
    'review',
    'danger',
    'dangerBg',
    'userBubble',
  ] as const
  return (
    <Surface style={[styles.pad, styles.wrap]}>
      {names.map((name) => (
        <View key={name} style={styles.swatch}>
          <View style={[styles.chip, { backgroundColor: color[name] }]} />
          <AppText variant="caption" tone="dim">
            {name}
          </AppText>
        </View>
      ))}
    </Surface>
  )
}

function SquaresPart() {
  return (
    <Surface style={styles.pad}>
      {[60, 36, 32].map((size) => (
        <View key={size} style={styles.row}>
          {STATES.map((state, index) => (
            <TaskSquare
              key={state}
              id={`AUR-${[1, 14, 162, 9, 1207][index]}`}
              state={state}
              size={size}
            />
          ))}
        </View>
      ))}
    </Surface>
  )
}

function TasksPart() {
  return (
    <ListGroup inset={ROW_INSET.square}>
      <TaskRow
        id="AUR-1"
        title="Rewrite the sync engine"
        state="needsYou"
        detail="Needs you: answer · 49 min"
        onPress={nothing}
      />
      <TaskRow
        id="AUR-6"
        title="Sign in with Apple"
        state="working"
        detail="Checking sign-in in Safari"
        time="12m"
        onPress={nothing}
      />
      <TaskRow
        id="AUR-8"
        title="Import from Bear"
        state="stopped"
        detail="Stopped: the tests failed"
        onPress={nothing}
      />
      <TaskRow id="AUR-3" title="App icon" state="done" detail="Merged today" onPress={nothing} />
      <TaskRow
        id="AUR-20"
        title="A task with a long name that needs a second line on most phones"
        state="idle"
        detail="Not started"
        onPress={nothing}
      />
    </ListGroup>
  )
}

function DecisionPart() {
  return (
    <View style={styles.part}>
      <DecisionBlock
        reason="answer"
        waited="49 min"
        question="Keep the edit when a note was deleted on another device?"
        context="Both happened while the devices were offline."
        options={[
          {
            key: 'keep',
            label: 'Keep the edit',
            consequence: 'The note comes back on every device.',
            main: true,
          },
          { key: 'drop', label: 'Keep it deleted', consequence: 'The edit is lost.' },
        ]}
        onChoose={nothing}
        onWrite={nothing}
      />
      <DecisionBlock
        reason="review"
        waited="22 min"
        question="Dark mode is ready to merge."
        options={[
          { key: 'merge', label: 'Merge', consequence: 'Into main.', main: true, note: '' },
          { key: 'back', label: 'Send back', consequence: 'Say what to change.' },
        ]}
        onChoose={nothing}
        disabled
      />
    </View>
  )
}

function ButtonsPart() {
  return (
    <Surface style={[styles.pad, styles.gap]}>
      <Button kind="primary" label="Merge" icon={GitMerge} onPress={nothing} />
      <Button label="Open the session" icon={SquareTerminal} onPress={nothing} />
      <Button kind="destructive" label="Stop the agent" onPress={nothing} />
      <Button kind="plain" label="Not now" onPress={nothing} />
      <Button kind="primary" label="Merge" disabled onPress={nothing} />
      <Button kind="primary" label="Merging" busy onPress={nothing} />
      <View style={styles.row}>
        <RoundButton label="Close" icon={X} onPress={nothing} />
        <RoundButton label="Dictate" icon={Mic} onPress={nothing} />
        <RoundButton main label="Add" icon={Plus} onPress={nothing} />
        <RoundButton main label="Add" icon={Plus} disabled onPress={nothing} />
      </View>
    </Surface>
  )
}

function ListsPart() {
  const [on, setOn] = useState(true)
  return (
    <ListGroup
      title="A group"
      count={5}
      footer="One sentence that explains the group."
      inset={ROW_INSET.icon}
    >
      <ListRow icon={Key} title="Credentials" value="3" onPress={nothing} />
      <ListRow
        icon={Bell}
        title="Notifications"
        detail="Only when it needs you"
        onPress={nothing}
      />
      <ListRow icon={Search} title="Only shows something" value="12.40" />
      <SwitchRow title="Keep awake" detail="While agents work" value={on} onChange={setOn} />
      <ListRow title="Remove this server" acts destructive onPress={nothing} />
    </ListGroup>
  )
}

/** The real hold, on the real server: for trying Undo, leaving the app, or losing the connection. */
function HoldPart() {
  const held = useHeld()
  const pool = useMobilePool()
  const [session] = pool ? pool.tables.session.keys() : []
  return (
    <ListGroup
      title="Try the undo hold"
      footer="Sends the words “Test message from the gallery” to one of your agents after 6 seconds."
    >
      <ListRow
        title="Send a test message"
        acts
        disabled={!session}
        onPress={() => {
          if (session)
            held.reply({
              sessionId: asSessionId(String(session)),
              text: 'Test message from the gallery',
              wake: false,
              message: 'Test message',
            })
        }}
      />
    </ListGroup>
  )
}

function ProgressPartView() {
  const some: ProgressPart[] = ['done', 'review', 'working', 'needsYou', 'stopped', 'open']
  return (
    <Surface style={[styles.pad, styles.gap]}>
      <SectionProgress parts={some} />
      <SectionProgress parts={['done', 'open']} />
      <SectionProgress parts={Array.from({ length: 32 }, (_, i) => (i < 20 ? 'done' : 'open'))} />
    </Surface>
  )
}

function MenusPart() {
  const [open, setOpen] = useState(false)
  const [range, setRange] = useState('7 days')
  return (
    <>
      <ListGroup>
        <Menu
          label="Range"
          items={['5 hours', '7 days'].map((label) => ({
            id: label,
            label,
            selected: label === range,
            onPress: () => setRange(label),
          }))}
        >
          {(onPress) => (
            <ListRow title="Range" value={range} acts {...(onPress ? { onPress } : {})} />
          )}
        </Menu>
        <ListRow title="Open a sheet" onPress={() => setOpen(true)} />
      </ListGroup>
      <Sheet
        visible={open}
        title="Write an answer"
        onClose={() => setOpen(false)}
        action={{ label: 'Send', onPress: () => setOpen(false) }}
      >
        <ListGroup kind="ground">
          <ListRow title="A row on a sheet" />
          <ListRow title="Another row" />
        </ListGroup>
      </Sheet>
    </>
  )
}

function UndoPart() {
  const bars = [
    held('held'),
    held('waiting'),
    held('sending'),
    held('sent'),
    held('confirm', { message: 'Merge “Dark mode”', final: true }),
    held('refused', { message: 'Merge “Dark mode”', reason: 'the branch has conflicts' }),
  ]
  return (
    <View style={styles.gap}>
      {bars.map((entry) => {
        const { message, action } = undoBarFor(entry)
        const discard = { label: 'Discard', onPress: nothing }
        return (
          <UndoBar
            key={entry.state}
            message={message}
            actions={
              action === 'undo'
                ? [{ label: 'Undo', onPress: nothing }]
                : action === 'confirm'
                  ? [discard, { label: 'Do it now', onPress: nothing }]
                  : action === 'recover'
                    ? [discard, { label: 'Try again', onPress: nothing }]
                    : []
            }
          />
        )
      })}
    </View>
  )
}

function StatesPart() {
  return (
    <View style={styles.gap}>
      <OfflineNotice since="9:40" />
      <OfflineNotice connecting />
      <LoadingRows rows={2} />
      <Surface>
        <EmptyState
          icon={Bell}
          title="Nothing needs you"
          body="Questions and finished work appear here."
          action={{ label: 'New task', onPress: nothing }}
        />
      </Surface>
      <Surface>
        <FailedState
          title="Could not load the pull requests"
          body="GitHub did not answer."
          onRetry={nothing}
        />
      </Surface>
    </View>
  )
}

function HapticsPart() {
  return (
    <ListGroup>
      {(Object.keys(haptic) as (keyof typeof haptic)[]).map((name) => (
        <ListRow key={name} title={name} acts onPress={haptic[name]} />
      ))}
    </ListGroup>
  )
}

const styles = StyleSheet.create({
  part: { gap: space.sm },
  pad: { padding: space.lg, gap: space.sm },
  gap: { gap: space.md },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  wrap: { flexDirection: 'row', flexWrap: 'wrap' },
  swatch: { width: 84, gap: space.xs },
  chip: { height: 40, borderRadius: 10, borderWidth: 1, borderColor: color.borderStrong },
})
