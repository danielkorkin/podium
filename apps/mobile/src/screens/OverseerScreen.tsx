/**
 * THE OVERSEER ON THE PHONE (POD-166, option A of the concept on POD-149): one screen over the
 * desktop page's own view model. What waits for the person comes first, then the log, or the
 * handover once they are back. It is no task: no number, no list of tasks, no count of sessions.
 *
 * `?item=<entryId>` opens it at that item: a notice, and a push about one, lead there.
 */
import { useCommands } from '@podium/client-core/react'
import type { OverseerEntryModel } from '@podium/client-graph/models'
import {
  ALWAYS_WAITS,
  AWAY_CHOICE_LABEL,
  AWAY_KIND_COPY,
  fullTime,
  OVERSEER_FILTER_LABEL,
  overseerClock,
  runDay,
  span,
} from '@podium/client-graph/overseer-copy'
import {
  OVERSEER_LOG_FILTERS,
  OverseerScreen as OverseerModel,
} from '@podium/client-graph/overseer-screen'
import { myPreferences } from '@podium/client-graph/per-user-records'
import type { MobxPool } from '@podium/client-graph/pool'
import type { SessionId } from '@podium/model'
import { AWAY_PROMPT_KINDS } from '@podium/model/browser'
import type { SyncSubmitTransport } from '@podium/protocol'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { observer } from 'mobx-react-lite'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { FlatList, Platform, StyleSheet, Text, View } from 'react-native'
import { useTrpc } from '../client/hooks'
import { useMobilePool, useMobilePoolProjection } from '../client/mobile-pool'
import type { MobileTrpc } from '../client/trpc'
import { ActionSheet } from '../components/ActionSheet'
import { Icon } from '../components/Icon'
import { InsetGroup, insetRow } from '../components/InsetGroup'
import { ChevronDown } from '../components/icons'
import { DRAG_DISMISS_MODE } from '../components/KeyboardDragBoundary'
import { listWindow } from '../components/list-window'
import { LeavingForm } from '../components/overseer/LeavingForm'
import { LogEntry } from '../components/overseer/LogEntry'
import { OverseerComposer } from '../components/overseer/OverseerComposer'
import { MainButton, Problem, QuietLink, words } from '../components/overseer/parts'
import { type OverseerActions, WaitingItems } from '../components/overseer/WaitingItems'
import { PressableScale } from '../components/PressableScale'
import { RichMarkdown } from '../components/RichMarkdown'
import { Screen } from '../components/Screen'
import { useKeyboardLift } from '../hooks/useKeyboardHeight'
import { MOBILE_HOME } from '../lib/navigation'
import { sessionHref } from '../lib/session-route'
import { color, font, grid, sans } from '../theme/theme'

const ownerOf = (pool: MobxPool): string | undefined => myPreferences(pool)?.id

export const OverseerScreen = observer(function OverseerScreen() {
  const router = useRouter()
  const { item } = useLocalSearchParams<{ item?: string }>()
  const pool = useMobilePool()
  const trpc = useTrpc()
  const owner = useMobilePoolProjection(ownerOf, undefined)
  const { setPreferences } = useCommands<MobileTrpc>().preferences
  const screen = useMemo(
    () =>
      pool === null || owner === undefined
        ? null
        : new OverseerModel(
            { pool, transport: trpc as unknown as SyncSubmitTransport, setPreferences },
            owner,
          ),
    [pool, owner, trpc, setPreferences],
  )
  useEffect(() => screen?.focus(item || null), [screen, item])
  const actions = useMemo<OverseerActions>(
    () => ({
      openSession: (id) => router.push(sessionHref(id as SessionId, '/overseer')),
      openIssue: (id) => router.push(`/issue/${encodeURIComponent(id)}`),
    }),
    [router],
  )
  // Opened from a notice there may be nothing to go back to.
  const back = () => (router.canGoBack() ? router.back() : router.replace(MOBILE_HOME))
  return screen === null ? (
    <Screen title="Overseer" grouped onBack={Platform.OS === 'web' ? back : undefined}>
      <Text style={[words.quiet, styles.pending]}>Loading…</Text>
    </Screen>
  ) : (
    <OverseerPage screen={screen} actions={actions} onBack={back} />
  )
})

interface Part {
  readonly screen: OverseerModel
}

/** The screen, given its view model: what the harness draws too. */
export const OverseerPage = observer(function OverseerPage({
  screen,
  actions,
  onBack,
}: Part & { actions: OverseerActions; onBack: () => void }) {
  const lift = useKeyboardLift()
  const { state, leaving } = screen
  if (leaving !== null)
    return (
      <Screen
        title="I’m leaving"
        grouped
        backAs="text"
        backLabel="Not yet"
        onBack={() => screen.cancelLeaving()}
      >
        <View style={[styles.fill, { paddingBottom: lift }]}>
          <LeavingForm screen={screen} draft={leaving} onSession={actions.openSession} />
        </View>
      </Screen>
    )
  return (
    <Screen
      title="Overseer"
      grouped
      onBack={Platform.OS === 'web' ? onBack : undefined}
      right={state === 'present' ? undefined : <AwaySwitch screen={screen} />}
    >
      <View style={[styles.fill, { paddingBottom: lift }]}>
        <Body screen={screen} actions={actions} />
        <OverseerComposer screen={screen} lifted={lift > 0} />
      </View>
    </Screen>
  )
})

const AwaySwitch = observer(function AwaySwitch({ screen }: Part) {
  const busy = screen.pending === 'away'
  const { away } = screen
  const label = away ? (busy ? 'Coming back…' : 'I’m back') : 'I’m leaving'
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={busy}
      hitSlop={10}
      onPress={() => (away ? void screen.comeBack() : screen.startLeaving())}
      style={styles.switch}
    >
      <Text style={styles.switchText}>{label}</Text>
    </PressableScale>
  )
})

const NO_ENTRIES: readonly OverseerEntryModel[] = []

const Body = observer(function Body({ screen, actions }: Part & { actions: OverseerActions }) {
  const list = useRef<FlatList<OverseerEntryModel>>(null)
  const top = useRef(0)
  const { state, showLog, log } = screen
  const logged = state === 'away' || (state === 'back' && showLog)
  // Newest first: the person reads what happened last.
  const entries = useMemo(() => (logged ? log.toReversed() : NO_ENTRIES), [logged, log])
  const settled = screen.focusedSettled
  const sessionId = screen.run?.sessionId
  return (
    <FlatList
      {...listWindow}
      ref={list}
      style={styles.fill}
      data={entries}
      keyExtractor={(entry) => entry.id}
      renderItem={({ item }) => <LogEntry entry={item} />}
      keyboardDismissMode={DRAG_DISMISS_MODE}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
      ListHeaderComponent={
        <View style={styles.sections}>
          {screen.problem?.about === 'away' ? <Problem message={screen.problem.message} /> : null}
          {state === 'away' ? <AwayLead screen={screen} /> : null}
          {settled ? (
            <Text style={[words.quiet, styles.inset]}>
              {settled.state === 'answered'
                ? `Already answered: ${settled.body}`
                : `This no longer waits for you: ${settled.body}`}
            </Text>
          ) : null}
          {screen.waiting.length > 0 ? (
            <View
              onLayout={({ nativeEvent }) => {
                top.current = nativeEvent.layout.y
              }}
            >
              <WaitingItems
                screen={screen}
                actions={actions}
                onFocused={(y) =>
                  // The first item is in view already, with what is above it.
                  y > 0 &&
                  list.current?.scrollToOffset({ offset: top.current + y, animated: false })
                }
              />
            </View>
          ) : null}
          {state === 'present' ? <Present screen={screen} /> : null}
          {state === 'back' ? <WelcomeBack screen={screen} /> : null}
          {logged ? <LogHead screen={screen} /> : null}
        </View>
      }
      ListFooterComponent={
        sessionId !== undefined && state !== 'present' ? (
          <View style={styles.footer}>
            <QuietLink label="Open its transcript" onPress={() => actions.openSession(sessionId)} />
          </View>
        ) : null
      }
    />
  )
})

const AwayLead = observer(function AwayLead({ screen }: Part) {
  const { run, until, latest } = screen
  return (
    <View style={[styles.lead, styles.inset]}>
      <Text style={words.quiet}>
        {run ? `Away since ${overseerClock(run.startedAt)}` : 'Away'}
        {until ? `, until ${overseerClock(until)}` : ''}
      </Text>
      {latest ? (
        <RichMarkdown text={latest.body} textStyle={words.lead} />
      ) : (
        <Text style={words.lead}>
          {run
            ? 'The Overseer keeps your agents working. What it does shows in the log.'
            : 'The Overseer is starting. What it does shows in the log.'}
        </Text>
      )}
    </View>
  )
})

const LogHead = observer(function LogHead({ screen }: Part) {
  const [choosing, setChoosing] = useState(false)
  const label = OVERSEER_FILTER_LABEL[screen.filter]
  return (
    <View>
      <View style={[styles.logHead, styles.inset]}>
        <Text style={words.heading} accessibilityRole="header">
          Log
        </Text>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={`Show in the log, ${label}`}
          hitSlop={10}
          onPress={() => setChoosing(true)}
          style={styles.filter}
        >
          <Text style={styles.filterText}>{label}</Text>
          <Icon as={ChevronDown} size={13} color={color.textDim} />
        </PressableScale>
      </View>
      {screen.log.length === 0 ? (
        <Text style={[words.quiet, styles.inset]}>
          {!screen.entriesHeld ? 'Loading…' : screen.filter === 'all' ? 'Nothing yet.' : 'None.'}
        </Text>
      ) : null}
      <ActionSheet
        visible={choosing}
        title="Show in the log"
        actions={OVERSEER_LOG_FILTERS.map((filter) => ({
          label: OVERSEER_FILTER_LABEL[filter],
          selected: screen.filter === filter,
          onPress: () => screen.setFilter(filter),
        }))}
        onClose={() => setChoosing(false)}
      />
    </View>
  )
})

const WelcomeBack = observer(function WelcomeBack({ screen }: Part) {
  const { run, showLog } = screen
  if (run === undefined) return null
  return (
    <>
      <View style={styles.lead}>
        <Text style={[styles.welcome, styles.inset]} accessibilityRole="header">
          Welcome back
        </Text>
        <Text style={[words.quiet, styles.inset]}>
          {run.endedAt
            ? `You were away for ${span(run.startedAt, run.endedAt)}, from ${fullTime(run.startedAt)}.`
            : `Away since ${fullTime(run.startedAt)}.`}
        </Text>
      </View>
      {showLog ? null : (
        <>
          <Handover screen={screen} />
          <Told title="Decided for you" screen={screen} kinds={DECIDED} />
          <Told title="Moved on" screen={screen} kinds={MOVED} />
        </>
      )}
      <View style={styles.inset}>
        <QuietLink
          label={showLog ? 'Show the summary' : 'Show the full log'}
          onPress={() => screen.setShowLog(!showLog)}
        />
      </View>
    </>
  )
})

/** What the overseer wrote of the shown run. */
const Handover = observer(function Handover({ screen }: Part) {
  const { run } = screen
  return (
    <Paper>
      {screen.writingHandover ? (
        <Text style={words.lead}>The Overseer is writing your handover.</Text>
      ) : run?.handover ? (
        <RichMarkdown text={run.handover} textStyle={words.lead} />
      ) : (
        <Text style={words.lead}>There is no handover for this time.</Text>
      )}
      {run?.handover && run.handoverSource === 'log' ? (
        <Text style={words.quiet}>
          The Overseer could not write this one. Podium put it together from the log.
        </Text>
      ) : null}
    </Paper>
  )
})

const DECIDED = ['decided', 'accepted'] as const
const MOVED = ['moved'] as const

const Told = observer(function Told({
  title,
  screen,
  kinds,
}: Part & { title: string; kinds: readonly OverseerEntryModel['kind'][] }) {
  const entries = kinds.flatMap((kind) => screen.ofKind(kind))
  if (entries.length === 0) return null
  return (
    <InsetGroup header={title}>
      {entries.map((entry) => (
        <View key={entry.id} style={styles.told}>
          <RichMarkdown text={entry.body} textStyle={words.lead} />
          {entry.why ? <Text style={words.quiet}>{entry.why}</Text> : null}
        </View>
      ))}
    </InsetGroup>
  )
})

const Present = observer(function Present({ screen }: Part) {
  const { note, standingInstructions, policy, run } = screen
  return (
    <>
      <View style={styles.lead}>
        <Text style={[words.lead, styles.inset]}>
          When you leave, the Overseer keeps your agents working. It answers what you let it answer,
          holds the rest, and writes you a handover.
        </Text>
        <MainButton
          label="I’m leaving"
          filled={screen.waiting[0]?.kind !== 'blocked'}
          onPress={() => screen.startLeaving()}
        />
      </View>
      <Note
        title="Notes for next time"
        text={note}
        none="Nothing yet. What you write to the Overseer while you are here waits for it."
      />
      <Note
        title="Standing instructions"
        text={standingInstructions}
        none="None. What you write there holds every time you leave."
      />
      {policy ? (
        <InsetGroup
          header="When an agent asks"
          footer={`${ALWAYS_WAITS} Change these choices and the standing instructions in Settings → Overseer in the web or desktop app.`}
        >
          {AWAY_PROMPT_KINDS.map((kind) => (
            <View key={kind} style={insetRow.row}>
              <Text style={[insetRow.label, styles.fill]}>{AWAY_KIND_COPY[kind].label}</Text>
              <Text style={insetRow.value}>{AWAY_CHOICE_LABEL[policy[kind]]}</Text>
            </View>
          ))}
        </InsetGroup>
      ) : null}
      {run?.endedAt ? (
        <View>
          <Text style={[words.quiet, styles.inset, styles.lastTime]} accessibilityRole="header">
            {`Last time: ${runDay(run.startedAt)}, ${span(run.startedAt, run.endedAt)}`}
          </Text>
          <Handover screen={screen} />
        </View>
      ) : null}
    </>
  )
})

function Note({ title, text, none }: { title: string; text: string; none: string }) {
  return (
    <InsetGroup header={title}>
      <Text style={[text ? words.lead : words.quiet, styles.told]}>{text || none}</Text>
    </InsetGroup>
  )
}

function Paper({ children }: { children: ReactNode }) {
  return (
    <InsetGroup>
      <View style={styles.paper}>{children}</View>
    </InsetGroup>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  pending: { padding: grid(4) },
  content: { padding: grid(4), paddingBottom: grid(6) },
  sections: { gap: grid(5) },
  /** The text axis of the cards. */
  inset: { paddingHorizontal: grid(3) },
  lead: { gap: grid(3) },
  welcome: { ...sans(600), color: color.text, fontSize: font.title, lineHeight: 28 },
  told: { paddingHorizontal: grid(3), paddingVertical: grid(3), gap: grid(1) },
  paper: { padding: grid(3), gap: grid(2) },
  lastTime: { paddingBottom: 6 },
  logHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: grid(2),
  },
  filter: { minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: 4 },
  filterText: { ...sans(400), color: color.textDim, fontSize: font.small },
  footer: { paddingHorizontal: grid(3), paddingTop: grid(4) },
  switch: { minHeight: 34, justifyContent: 'center', paddingHorizontal: 4 },
  switchText: { ...sans(500), color: color.accentTint, fontSize: font.small },
})
