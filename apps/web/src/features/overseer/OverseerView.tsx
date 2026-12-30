/**
 * THE OVERSEER'S PAGE (POD-165, option A of the concept on POD-149): the present, leaving, away,
 * blocked and welcome-back states over one view model (`OverseerScreen`).
 *
 * Left: how things stand, whom it watches and what tells it. Right: the log or the handover, what
 * waits for the person, and the box to write to it. Its transcript is one step deeper. The overseer
 * is no task and never has a number.
 */
import { useCommands, useRequestClient, useUi } from '@podium/client-core/react'
import type { SessionView } from '@podium/client-core/session-values'
import type {
  OverseerEntryModel,
  SessionModel,
  SubscriptionModel,
} from '@podium/client-graph/models'
import {
  AWAY_CHOICE_LABEL,
  AWAY_KIND_COPY,
  fullTime,
  OVERSEER_FILTER_LABEL,
  overseerClock,
  overseerKindLabel,
  runDay,
  span,
} from '@podium/client-graph/overseer-copy'
import { OVERSEER_LOG_FILTERS, OverseerScreen } from '@podium/client-graph/overseer-screen'
import { myPreferences } from '@podium/client-graph/per-user-records'
import { observer } from '@podium/client-graph/react'
import { asIssueId, asSessionId, monitorEventOf } from '@podium/model'
import { AWAY_PROMPT_KINDS, SESSION_WORD_LABEL, type SessionWord } from '@podium/model/browser'
import type { SyncSubmitTransport } from '@podium/protocol'
import {
  ArrowRight,
  ArrowUp,
  Check,
  Clock,
  Gauge,
  GitBranch,
  Hand,
  ListChecks,
  type LucideIcon,
  MessageSquare,
  Terminal,
  Users,
} from 'lucide-react'
import { type JSX, useEffect, useMemo, useRef, useState } from 'react'
import { useWorklistPool, useWorklistPoolProjection } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import { type StatusTone, StatusWord } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Hint } from '@/components/ui/hint'
import { IconButton } from '@/components/ui/icon-button'
import { ListRow } from '@/components/ui/list-row'
import { SegmentedControl } from '@/components/ui/segmented'
import { EmptyState, InlineError, LoadingState } from '@/components/ui/states'
import { Textarea } from '@/components/ui/textarea'
import { StableMarkdown } from '@/features/chat/ChatBlockView'
import { agentFleetTileTint, agentIconFor } from '@/lib/agent-tone'
import { renderMarkdown } from '@/lib/markdown'
import { FoldSpace } from '@/lib/motion'
import { useKnownRefPrefixesVersion } from '@/lib/use-known-ref-prefixes'
import { cn } from '@/lib/utils'
import { sessionDisplayName } from '@/lib/WorkerLabel'
import { LeavingDialog } from './LeavingDialog'
import { OverseerIcon } from './OverseerIcon'
import { WaitingCards } from './WaitingCards'

/** Where the page leads; the harness passes its own. */
export interface OverseerActions {
  openSession(sessionId: string): void
  /** The session at its terminal, for a prompt only the terminal can answer. */
  openTerminal(sessionId: string): void
  openIssue(issueId: string): void
  openFile(sessionId: string, path: string): void
  openSettings(): void
}

const ownerOf = (pool: Parameters<typeof myPreferences>[0]): string | undefined =>
  myPreferences(pool)?.id

export function OverseerView(): JSX.Element {
  const owner = useWorklistPoolProjection(ownerOf, undefined)
  return owner === undefined ? (
    <LoadingState className="flex-1" />
  ) : (
    <OverseerHost key={owner} owner={owner} />
  )
}

const OverseerHost = observer(function OverseerHost({
  owner,
}: {
  owner: string
}): JSX.Element | null {
  const trpc = useRequestClient<Trpc>()
  const pool = useWorklistPool()
  const ui = useUi()
  const setPreferences = useCommands<Trpc>().preferences.setPreferences
  const [screen] = useState(() =>
    pool === null
      ? null
      : new OverseerScreen(
          { pool, transport: trpc as unknown as SyncSubmitTransport, setPreferences },
          owner,
        ),
  )
  const focus = ui.overseerEntryId
  useEffect(() => screen?.focus(focus), [screen, focus])
  const actions = useMemo<OverseerActions>(
    () => ({
      openSession: (id) => ui.navigateToSession(id),
      openTerminal: (id) => {
        ui.setPanelMode(asSessionId(id), 'native')
        ui.navigateToSession(id)
      },
      openIssue: (id) => ui.setOpenIssueId(asIssueId(id)),
      openFile: (id, path) => ui.openFile(asSessionId(id), path),
      openSettings: () => ui.setSettingsTab('overseer'),
    }),
    [ui],
  )
  return screen === null ? null : <OverseerPage screen={screen} actions={actions} />
})

interface Part {
  readonly screen: OverseerScreen
  readonly actions: OverseerActions
}

/** The page, given its view model: what the harness draws too. */
export const OverseerPage = observer(function OverseerPage({ screen, actions }: Part): JSX.Element {
  const { state, run } = screen
  const busy = screen.pending === 'away'
  const line =
    state === 'away'
      ? [
          run ? `Away since ${overseerClock(run.startedAt)}` : 'Away',
          screen.until ? `until ${overseerClock(screen.until)}` : null,
        ]
          .filter(Boolean)
          .join(', ')
      : 'You are here, away mode is off.'
  return (
    <section className="flex min-w-0 flex-1 flex-col overflow-hidden" aria-label="Overseer">
      <div className="flex items-center justify-between gap-3 border-border border-b px-4 py-3 md:px-6">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 type-title font-semibold text-text-strong">
            <OverseerIcon size={16} className="text-text-dim" />
            Overseer
          </h2>
          <p className="truncate type-secondary text-muted-foreground">{line}</p>
        </div>
        {state === 'away' ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            pending={busy}
            pendingLabel="Coming back…"
            onClick={() => void screen.comeBack()}
          >
            I’m back
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            // One gold button at a time: what is blocked on the person comes first.
            variant={screen.waiting[0]?.kind === 'blocked' ? 'outline' : 'default'}
            onClick={() => screen.startLeaving()}
          >
            I’m leaving
          </Button>
        )}
      </div>
      {screen.problem?.about === 'away' && (
        <InlineError className="px-4 pt-2 md:px-6">{screen.problem.message}</InlineError>
      )}
      <div className="overseer-body" data-state={state}>
        <div className="overseer-columns">
          <Deck screen={screen} actions={actions} />
          <Sheet screen={screen} actions={actions} />
        </div>
      </div>
      <LeavingDialog screen={screen} actions={actions} />
    </section>
  )
})

const Deck = observer(function Deck({ screen, actions }: Part): JSX.Element {
  return (
    <div className="overseer-deck">
      {screen.state === 'away' ? (
        <AwayDeck screen={screen} actions={actions} />
      ) : (
        <HereDeck screen={screen} actions={actions} />
      )}
    </div>
  )
})

const AwayDeck = observer(function AwayDeck({ screen, actions }: Part): JSX.Element {
  const { run, latest, agents, monitors } = screen
  const sessionId = run?.sessionId
  return (
    <>
      {latest ? (
        <div>
          <Words text={latest.body} sessionId={sessionId} actions={actions} />
          <p className="overseer-faint mt-1">Updated {overseerClock(latest.createdAt)}</p>
        </div>
      ) : (
        <p className="overseer-lead">
          The Overseer keeps your agents working. What it does shows in the log.
        </p>
      )}
      <DeckSection title="Under watch" count={agents.length}>
        {agents.length === 0 && <p className="overseer-faint">No agent of yours is open.</p>}
        {agents.map((session) => (
          <AgentRow
            key={session.id}
            session={session as SessionModel & SessionView}
            screen={screen}
            onOpen={actions.openSession}
          />
        ))}
      </DeckSection>
      <DeckSection title="What it watches">
        {monitors.length === 0 && (
          <p className="overseer-faint">Its monitors show here once it has started.</p>
        )}
        {monitors.map((monitor) => (
          <MonitorRow key={monitor.id} monitor={monitor} />
        ))}
      </DeckSection>
      {sessionId !== undefined && (
        <Button
          size="sm"
          variant="outline"
          className="mt-6 self-start"
          onClick={() => actions.openSession(sessionId)}
        >
          Open its transcript
        </Button>
      )}
    </>
  )
})

const HereDeck = observer(function HereDeck({ screen, actions }: Part): JSX.Element {
  const { note, standingInstructions, policy, earlier, run } = screen
  return (
    <>
      <p className="overseer-lead">
        When you leave, the Overseer keeps your agents working. It answers what you let it answer,
        holds the rest, and writes you a handover.
      </p>
      <DeckSection title="Notes for next time">
        <p className={note ? 'overseer-said' : 'overseer-faint'}>
          {note || 'Nothing yet. What you write to the Overseer while you are here waits for it.'}
        </p>
      </DeckSection>
      <DeckSection title="Standing instructions" action="Edit" onAction={actions.openSettings}>
        <p className={standingInstructions ? 'overseer-said' : 'overseer-faint'}>
          {standingInstructions || 'None. What you write there holds every time you leave.'}
        </p>
      </DeckSection>
      {policy && (
        <DeckSection title="When an agent asks" action="Edit" onAction={actions.openSettings}>
          {AWAY_PROMPT_KINDS.map((kind) => (
            <div key={kind} className="overseer-policy">
              <span className="min-w-0 flex-1 truncate">{AWAY_KIND_COPY[kind].label}</span>
              <span className="overseer-faint">{AWAY_CHOICE_LABEL[policy[kind]]}</span>
            </div>
          ))}
        </DeckSection>
      )}
      {earlier.length > 0 && (
        <DeckSection title="Earlier">
          {earlier.map((one) => (
            <ListRow
              key={one.id}
              className="-mx-2"
              title={runDay(one.startedAt)}
              trailing={one.endedAt && span(one.startedAt, one.endedAt)}
              selected={one === run}
              onClick={() => screen.chooseRun(one.runId)}
            />
          ))}
        </DeckSection>
      )}
    </>
  )
})

function DeckSection({
  title,
  count,
  action,
  onAction,
  children,
}: {
  title: string
  count?: number
  action?: string
  onAction?: () => void
  children: React.ReactNode
}): JSX.Element {
  return (
    <section className="overseer-section">
      <h3>
        {title}
        {count ? <span className="overseer-count">{count}</span> : null}
        {action && (
          <Button size="xs" variant="ghost" className="-mr-2 ml-auto" onClick={onAction}>
            {action}
          </Button>
        )}
      </h3>
      {children}
    </section>
  )
}

const WORD_TONE: Readonly<Record<SessionWord, StatusTone>> = {
  working: 'working',
  waiting: 'idle',
  unknown: 'idle',
  idle: 'idle',
  'needs-you': 'needs-you',
  error: 'error',
  done: 'done',
}

const AgentRow = observer(function AgentRow({
  session,
  screen,
  onOpen,
}: {
  session: SessionModel & SessionView
  screen: OverseerScreen
  onOpen: (sessionId: string) => void
}): JSX.Element {
  const Icon = agentIconFor(session.agentKind)
  return (
    <ListRow
      className="-mx-2"
      leading={
        <span
          className={cn(
            'flex size-4 flex-none items-center justify-center rounded-sm border',
            agentFleetTileTint(session.agentKind),
          )}
        >
          {Icon ? <Icon size={11} strokeWidth={1.8} aria-hidden="true" /> : '✳'}
        </span>
      }
      title={sessionDisplayName(session)}
      trailing={
        <>
          <StatusWord tone={WORD_TONE[session.word]}>{SESSION_WORD_LABEL[session.word]}</StatusWord>
          <span className="overseer-ref">{screen.taskRefOf(session)}</span>
        </>
      }
      onClick={() => onOpen(session.id)}
    />
  )
})

const FAMILY_ICON: Readonly<Record<string, LucideIcon>> = {
  session: Users,
  task: ListChecks,
  time: Clock,
  limits: Gauge,
  git: GitBranch,
  command: Terminal,
}

/** What a monitor is set to, in its own filter names: plain text, a command's included. */
const settingsOf = (filter: Readonly<Record<string, string>> | undefined): string =>
  Object.entries(filter ?? {})
    .map(([name, value]) => (name === 'run' ? value : `${name} ${value}`))
    .join(', ')

const MonitorRow = observer(function MonitorRow({
  monitor,
}: {
  monitor: SubscriptionModel
}): JSX.Element {
  const event = monitorEventOf(monitor.event)
  const Icon = FAMILY_ICON[event?.entry.family ?? ''] ?? ListChecks
  const detail = settingsOf({ ...event?.filter, ...monitor.filter })
  // The catalogue's help goes on about options after its first sentence.
  const title = event?.entry.title.split(/\.(?:\s|$)/)[0] ?? monitor.event
  return (
    <div className="overseer-monitor" data-off={!monitor.enabled || undefined}>
      <Icon size={14} aria-hidden="true" className="mt-0.5 flex-none text-text-dim" />
      <span className="min-w-0 flex-1">
        {title}
        {detail && (
          <Hint label={detail}>
            <span className="overseer-detail">{detail}</span>
          </Hint>
        )}
      </span>
      {!monitor.enabled && <span className="overseer-faint">Paused</span>}
    </div>
  )
})

/** The agent's own words as the chat draws them: sanitized, its task references live. */
const Words = observer(function Words({
  text,
  sessionId,
  actions,
}: {
  text: string
  sessionId: string | undefined
  actions: OverseerActions
}): JSX.Element {
  const prefixes = useKnownRefPrefixesVersion()
  // biome-ignore lint/correctness/useExhaustiveDependencies: a newly known prefix links again
  const html = useMemo(() => renderMarkdown(text), [text, prefixes])
  return (
    <StableMarkdown
      className="overseer-words"
      html={html}
      sessionId={asSessionId(sessionId ?? '')}
      cwd=""
      openFile={actions.openFile}
    />
  )
})

const PARTS = [
  { value: 'summary', label: 'Summary' },
  { value: 'log', label: 'Full log' },
] as const

const Sheet = observer(function Sheet({ screen, actions }: Part): JSX.Element {
  const { state, run, showLog } = screen
  const over = state !== 'away' && run !== undefined
  return (
    <div className="overseer-sheet">
      {over ? (
        <header className="overseer-sheet-head">
          <h3>{state === 'back' && screen.chosenRunId === null ? 'Welcome back' : 'Handover'}</h3>
          <SegmentedControl
            size="sm"
            label="What to show"
            value={showLog ? 'log' : 'summary'}
            onValueChange={(part) => screen.setShowLog(part === 'log')}
            options={PARTS}
          />
        </header>
      ) : (
        <header className="overseer-sheet-head">
          <h3>Log</h3>
          {state === 'away' && <LogFilter screen={screen} />}
        </header>
      )}
      {over && !showLog ? (
        <Handover screen={screen} actions={actions} />
      ) : (
        <Log screen={screen} actions={actions} />
      )}
      <div className="overseer-dock">
        <WaitingCards screen={screen} actions={actions} />
        <Composer screen={screen} />
      </div>
    </div>
  )
})

const LogFilter = observer(function LogFilter({ screen }: { screen: OverseerScreen }): JSX.Element {
  return (
    <SegmentedControl
      size="sm"
      label="Show in the log"
      value={screen.filter}
      onValueChange={(filter) => screen.setFilter(filter)}
      options={OVERSEER_LOG_FILTERS.map((filter) => {
        const count = filter === 'all' ? 0 : screen.ofKind(filter).length
        const label = OVERSEER_FILTER_LABEL[filter]
        return { value: filter, label: count > 0 ? `${label} ${count}` : label }
      })}
    />
  )
})

const KIND_ICON: Readonly<Record<string, LucideIcon>> = {
  accepted: Check,
  decided: Check,
  moved: ArrowRight,
  noted: MessageSquare,
  blocked: Hand,
  held: Hand,
  asked: MessageSquare,
  said: MessageSquare,
}

const Log = observer(function Log({ screen, actions }: Part): JSX.Element {
  const { log } = screen
  const scroller = useRef<HTMLDivElement>(null)
  const newest = log.at(-1)?.id
  // A log is read from its end; one that was scrolled up stays where it is.
  const atEnd = useRef(true)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new last entry moves it
  useEffect(() => {
    const box = scroller.current
    if (box && atEnd.current) box.scrollTop = box.scrollHeight
  }, [newest, screen.filter])
  return (
    <div
      ref={scroller}
      className="overseer-scroll"
      onScroll={({ currentTarget: box }) => {
        atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 24
      }}
    >
      {log.length === 0 ? (
        screen.entriesHeld ? (
          <EmptyState title={screen.filter === 'all' ? 'Nothing yet.' : 'None.'} />
        ) : (
          <LoadingState />
        )
      ) : (
        <ol className="overseer-log">
          {log.map((entry) => (
            <LogRow
              key={entry.id}
              entry={entry}
              sessionId={screen.run?.sessionId}
              actions={actions}
            />
          ))}
        </ol>
      )}
    </div>
  )
})

const LogRow = observer(function LogRow({
  entry,
  sessionId,
  actions,
}: {
  entry: OverseerEntryModel
  sessionId: string | undefined
  actions: OverseerActions
}): JSX.Element {
  const [why, setWhy] = useState(false)
  const KindIcon = KIND_ICON[entry.kind] ?? MessageSquare
  return (
    <li className="overseer-entry" data-kind={entry.kind}>
      <Hint label={fullTime(entry.createdAt)}>
        <time dateTime={entry.createdAt}>{overseerClock(entry.createdAt)}</time>
      </Hint>
      <span className="overseer-kind">
        <KindIcon size={13} aria-hidden="true" />
        {overseerKindLabel(entry.kind)}
      </span>
      <div className="overseer-entry-text">
        {entry.kind === 'asked' ? (
          <p className="overseer-said">{entry.body}</p>
        ) : (
          <Words text={entry.body} sessionId={sessionId} actions={actions} />
        )}
        {entry.kind === 'asked' && entry.waits && (
          <p className="overseer-faint">No Overseer has read it yet.</p>
        )}
        {entry.answer && <p className="overseer-faint">You answered: {entry.answer}</p>}
        {entry.why && (
          <Button
            size="xs"
            variant="ghost"
            className="-ml-2"
            aria-expanded={why}
            onClick={() => setWhy(!why)}
          >
            Why
          </Button>
        )}
        <FoldSpace>{why && <p className="overseer-why">{entry.why}</p>}</FoldSpace>
      </div>
    </li>
  )
})

const Handover = observer(function Handover({ screen, actions }: Part): JSX.Element {
  const { run } = screen
  if (run === undefined) return <EmptyState title="Nothing yet." />
  const decided = [...screen.ofKind('decided'), ...screen.ofKind('accepted')]
  const moved = screen.ofKind('moved')
  return (
    <div className="overseer-scroll">
      <article className="overseer-handover">
        <p className="overseer-faint">
          {run.endedAt
            ? `You were away for ${span(run.startedAt, run.endedAt)}, from ${fullTime(run.startedAt)}.`
            : `Away since ${fullTime(run.startedAt)}.`}
        </p>
        {screen.writingHandover ? (
          <p className="overseer-lead mt-2">The Overseer is writing your handover.</p>
        ) : run.handover ? (
          <Words text={run.handover} sessionId={run.sessionId} actions={actions} />
        ) : (
          <p className="overseer-lead mt-2">There is no handover for this time.</p>
        )}
        {run.handover && run.handoverSource === 'log' && (
          <p className="overseer-faint mt-2">
            The Overseer could not write this one. Podium put it together from the log.
          </p>
        )}
        <Told title="Decided for you" entries={decided} run={run.sessionId} actions={actions} />
        <Told title="Moved on" entries={moved} run={run.sessionId} actions={actions} />
      </article>
    </div>
  )
})

const Told = observer(function Told({
  title,
  entries,
  run,
  actions,
}: {
  title: string
  entries: readonly OverseerEntryModel[]
  run: string | undefined
  actions: OverseerActions
}): JSX.Element | null {
  if (entries.length === 0) return null
  return (
    <section>
      <h4>
        {title}
        <span className="overseer-count">{entries.length}</span>
      </h4>
      {entries.map((entry) => (
        <div key={entry.id} className="overseer-told">
          <Words text={entry.body} sessionId={run} actions={actions} />
          {entry.why && <p className="overseer-why">{entry.why}</p>}
        </div>
      ))}
    </section>
  )
})

const Composer = observer(function Composer({ screen }: { screen: OverseerScreen }): JSX.Element {
  const away = screen.state === 'away'
  const label = away ? 'Write to the Overseer…' : 'Leave a note for the next time you go…'
  const send = () => void screen.write()
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <div className="overseer-composer">
        <Textarea
          aria-label={label.replace('…', '')}
          placeholder={label}
          rows={1}
          value={screen.message}
          onChange={(event) => screen.setMessage(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            send()
          }}
        />
        <IconButton
          type="submit"
          label="Send"
          disabled={screen.message.trim() === '' || screen.pending !== null}
        >
          <ArrowUp aria-hidden="true" />
        </IconButton>
      </div>
      {screen.problem?.about === 'write' ? (
        <InlineError className="mt-1.5">{screen.problem.message}</InlineError>
      ) : (
        screen.messageKept && (
          <p role="status" className="overseer-faint mt-1.5">
            {away
              ? 'Kept. The Overseer reads it as soon as it starts.'
              : 'Kept for the next time you leave.'}
          </p>
        )
      )}
    </form>
  )
})
