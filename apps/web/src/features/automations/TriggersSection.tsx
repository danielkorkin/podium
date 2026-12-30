import { useCommands, useCurrentPrincipal } from '@podium/client-core/react'
import type { SubscriptionModel } from '@podium/client-graph/models'
import { mySubscriptions } from '@podium/client-graph/workflow-views'
import {
  type MonitorEvent,
  type MonitorFamily,
  monitorEventOf,
  monitorNeeds,
  monitorSentence,
  type SubscriptionSourceKind,
  TRIGGER_EVENTS,
} from '@podium/model'
import { Bell, Check, Plus, Trash2 } from 'lucide-react'
import type { JSX } from 'react'
import { useCallback, useState } from 'react'
import { useWorklistPool, useWorklistPoolProjection } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import { Combobox, ComboboxOption } from '@/components/ui/combobox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { EmptyState, InlineError, LoadingState } from '@/components/ui/states'
import { Switch } from '@/components/ui/switch'
import { TargetName, TargetPicker } from '@/features/workflows/target-picker'
import { cn } from '@/lib/utils'

/** A trigger subscription as the pool's shared model (POD-6676): a synced
 *  record, keyed by its feed id; `subscriptionId` is its stored id. */
type Subscription = SubscriptionModel

const NO_SUBSCRIPTIONS: readonly Subscription[] = Object.freeze([])

/** What most triggers wait for, first in the list. Then every other event of the catalogue. */
const COMMON_EVENTS = [
  'issue.closed',
  'issue.stage_changed:review',
  'issue.needs_human',
  'session.finished',
  'session.errored',
  'session.waiting',
]
const EVENT_NAMES: readonly string[] = [
  ...new Set([...COMMON_EVENTS, ...TRIGGER_EVENTS.map(({ event }) => event)]),
]

const eventSentence = (name: string): string => {
  if (name === 'issue.stage_changed:review') return 'A task moved to review'
  const event = monitorEventOf(name)
  return event ? monitorSentence(event.entry) : name
}

const FAMILY_LABEL: Readonly<Record<MonitorFamily, string>> = {
  task: 'Tasks',
  session: 'Sessions',
  time: 'Time',
  limits: 'Plans and machines',
  git: 'Code',
  command: 'Commands',
}
const familyOf = (name: string): string => {
  const event = monitorEventOf(name)
  return event ? FAMILY_LABEL[event.entry.family] : ''
}

/** Relationship source refs — dynamic sets resolved against the subscriber's own
 *  subtree at match time (no explicit id needed). */
const RELATIONSHIP_REFS: Record<string, string> = {
  'my-children': 'Its direct subtasks',
  'my-subtree': 'Everything below it',
}

type SourceKind = Exclude<SubscriptionSourceKind, 'none'>

/** Where an event can be watched, in the order it is offered. */
const SOURCE_ORDER: readonly SourceKind[] = [
  'relationship',
  'issue',
  'session',
  'mine',
  'repo',
  'machine',
  'plan',
]

function sourceLabel(kind: SourceKind, entry: MonitorEvent): string {
  if (kind === 'mine') {
    if (entry.sources.includes('plan')) return 'All my plans'
    if (entry.sources.includes('machine')) return 'All my machines'
    return entry.sources.includes('session') ? 'All my sessions' : 'All my tasks'
  }
  return {
    relationship: 'Its subtasks',
    issue: 'A task',
    session: 'A session',
    repo: 'Its project',
    machine: 'Its machine',
    plan: 'Its plan',
  }[kind]
}

const SUBSCRIBER_KINDS: Record<SubscriberKind, string> = { issue: 'A task', session: 'A session' }

/** The four code-defined default subscriptions the steward always applies. Shown
 *  read-only so people know they exist. */
const BUILTIN_DEFAULTS = [
  'A subtask is closed: its parent task is told',
  'A subtask moves to review: its parent task is told',
  'A subtask needs a person: its parent task is told',
  'A blocking task is closed: the task that waited on it is told',
] as const

/** Human summary for a subscription source. */
function sourceSummary(s: Subscription): string {
  if (s.sourceKind === 'relationship') {
    const rel = RELATIONSHIP_REFS.find((r) => r.value === s.sourceRef)
    return rel ? rel.label.toLowerCase() : s.sourceRef
  }
  // A monitor may also watch all of the person's work, or no subject at all (POD-155).
  if (s.sourceKind === 'mine') return 'all my work'
  if (s.sourceKind === 'none') return 'nothing'
  return `${s.sourceKind} ${s.sourceRef}`
}

/** How a match reaches the subscriber, in words. */
const DELIVERY: Record<Subscription['delivery'], string> = {
  nudge: 'Message in the session',
  notify: 'Notification to your phone',
  'nudge+notify': 'Message in the session and notification to your phone',
  none: 'Not delivered anywhere',
}

function SourceText({ sub }: { sub: Subscription }): JSX.Element {
  const ofSession =
    sub.event.startsWith('session.') || monitorEventOf(sub.event)?.entry.family === 'session'
  if (sub.sourceKind === 'issue' || sub.sourceKind === 'session')
    return (
      <>
        “<TargetName kind={sub.sourceKind} id={sub.sourceRef} />”
      </>
    )
  const about = sub.event.startsWith('session.') ? 'a session on ' : ''
  return (
    <>
      {about}
      {sub.sourceRef === 'my-children' ? 'one of its subtasks' : 'any task below it'}
    </>
  )
}

/** What a trigger waits for. A monitor's event (POD-155) reads as the catalogue names it. */
function WhenText({ sub }: { sub: Subscription }): JSX.Element {
  const verb = EVENT_VERBS[sub.event]
  if (verb !== undefined)
    return (
      <>
        When <SourceText sub={sub} /> {verb}
      </>
    )
  const event = monitorEventOf(sub.event)
  const title = event ? monitorSentence(event.entry) : sub.event
  const settings = Object.values({ ...event?.filter, ...sub.filter }).join(', ')
  const watched = ['issue', 'session', 'relationship', 'mine'].includes(sub.sourceKind)
  return (
    <>
      When this happens{watched && ' to '}
      {watched && <SourceText sub={sub} />}: {title}
      {settings && ` (${settings})`}
    </>
  )
}

/**
 * The Notification triggers surface — real, backend-wired event subscriptions.
 * Lists my subscriptions from the pool, toggles/deletes them, shows the
 * code-defined defaults read-only, and composes new custom triggers.
 */
export function TriggersSection({ trpc }: { trpc: Trpc }): JSX.Element {
  // My subscriptions are synced records (POD-6676): a toggle or a removal on my
  // other device, or a new one an agent made, shows here without a request, and
  // the saved copy answers offline. A toggle and a removal are generic edits,
  // queued and painted at once; a refusal shows in the outbox's notices.
  const principal = useCurrentPrincipal()
  const pool = useWorklistPool()
  const viewer = principal?.userId
  const read = useCallback(
    (p: Parameters<typeof mySubscriptions>[0]) => mySubscriptions(p, viewer),
    [viewer],
  )
  const subs = useWorklistPoolProjection(read, NO_SUBSCRIPTIONS)
  const { setSubscriptionEnabled, removeSubscription } = {
    setSubscriptionEnabled: useCommands<Trpc>().automations.setSubscriptionEnabled,
    removeSubscription: useCommands<Trpc>().automations.removeSubscription,
  }
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)

  const setEnabled = (id: string, enabled: boolean): void => {
    setError('')
    setSubscriptionEnabled(id, enabled).catch((e: unknown) =>
      setError(e instanceof Error ? e.message : String(e)),
    )
  }

  const remove = (id: string): void => {
    setError('')
    removeSubscription(id).catch((e: unknown) =>
      setError(e instanceof Error ? e.message : String(e)),
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 type-primary font-medium text-text-strong">
            <Bell size={14} aria-hidden="true" className="text-muted-foreground" /> Notification
            triggers
          </h3>
          <p className="type-secondary text-pretty text-muted-foreground">
            Tell a task or a session when something happens to another one.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="flex-none"
          onClick={() => setCreating(true)}
        >
          <Plus size={14} aria-hidden="true" /> New trigger
        </Button>
      </div>

      {error && <InlineError>{error}</InlineError>}

      {pool === null ? (
        <LoadingState size="sm" label="Loading triggers…" />
      ) : subs.length === 0 ? (
        <EmptyState
          size="sm"
          icon={<Bell />}
          title="No triggers of your own yet."
          className="rounded-lg border border-border"
        >
          For example: when a task is closed, tell the session that was waiting for it.
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-2">
          {subs.map((s) => (
            <TriggerRow
              key={s.id}
              sub={s}
              onToggle={(v) => setEnabled(s.id, v)}
              onRemove={() => remove(s.id)}
            />
          ))}
        </div>
      )}

      <div className="mt-2">
        <h4 className="mb-1 type-secondary font-medium text-foreground">Always on</h4>
        <ul className="flex flex-col gap-1">
          {BUILTIN_DEFAULTS.map((d) => (
            <li key={d} className="flex items-start gap-2 type-secondary text-muted-foreground">
              <Check size={13} aria-hidden="true" className="mt-0.5 flex-none" />
              <span className="min-w-0 text-pretty">{d}</span>
            </li>
          ))}
        </ul>
      </div>

      {creating && (
        <NewTriggerDialog
          trpc={trpc}
          onClose={() => setCreating(false)}
          // The new subscription arrives on the feed; nothing to re-read.
          onCreated={() => setCreating(false)}
        />
      )}
    </div>
  )
}

function TriggerRow({
  sub,
  onToggle,
  onRemove,
}: {
  sub: Subscription
  onToggle: (enabled: boolean) => void
  onRemove: () => void
}): JSX.Element {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p
          className={cn(
            'type-primary text-pretty',
            sub.enabled ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          When <SourceText sub={sub} /> {EVENT_VERBS[sub.event] ?? sub.event}, tell “
          <TargetName kind={sub.subscriberKind} id={sub.subscriberId} />”
        </p>
        <p className="type-secondary text-muted-foreground">
          {DELIVERY[sub.delivery]}
          {sub.origin === 'default' && ' · set up by Podium'}
        </p>
      </div>
      <Switch
        checked={sub.enabled}
        onCheckedChange={onToggle}
        aria-label={`${sub.enabled ? 'Turn off' : 'Turn on'} this trigger`}
      />
      <IconButton label="Delete trigger" className="text-muted-foreground" onClick={onRemove}>
        <Trash2 size={14} aria-hidden="true" />
      </IconButton>
    </div>
  )
}

type SubscriberKind = 'issue' | 'session'

/**
 * The "New trigger" composer — creates a real custom subscription via
 * `subscriptionAdd`. As the operator UI it always sends an explicit subscriber.
 */
function NewTriggerDialog({
  trpc,
  onClose,
  onCreated,
}: {
  trpc: Trpc
  onClose: () => void
  onCreated: () => void
}): JSX.Element {
  const [event, setEvent] = useState('issue.closed')
  const [chosenSource, setChosenSource] = useState<SourceKind>('relationship')
  /** What the chosen event cannot do without: a timer's time, a lock's name. */
  const [given, setGiven] = useState<Readonly<Record<string, string>>>({})
  const [relRef, setRelRef] = useState('my-children')
  const [sourceRef, setSourceRef] = useState('')
  const [subscriberKind, setSubscriberKind] = useState<SubscriberKind>('issue')
  const [subscriberId, setSubscriberId] = useState('')
  const [nudge, setNudge] = useState(true)
  const [notify, setNotify] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const entry = monitorEventOf(event)?.entry as MonitorEvent
  // A task runs on no plan of its own.
  const sources = SOURCE_ORDER.filter(
    (kind) => entry.sources.includes(kind) && !(kind === 'plan' && subscriberKind === 'issue'),
  )
  const sourceKind = sources.includes(chosenSource) ? chosenSource : sources[0]
  const picksSource = sourceKind === 'issue' || sourceKind === 'session'
  // The server knows which project, machine and plan the one that is told uses.
  const ref = sourceKind === 'relationship' ? relRef : picksSource ? sourceRef : ''
  const needs = monitorNeeds(entry)
  const canCreate =
    (ref !== '' || !picksSource) &&
    needs.every(([key]) => given[key]?.trim()) &&
    subscriberId !== '' &&
    (nudge || notify) &&
    !saving

  const create = (): void => {
    if (!canCreate) return
    setSaving(true)
    setError('')
    trpc.issues.subscriptionAdd
      .mutate({
        event,
        source: { kind: sourceKind ?? 'none', ref },
        subscriber: { kind: subscriberKind, id: subscriberId },
        deliver: { nudge, notify },
        ...(needs.length === 0
          ? {}
          : {
              filter: Object.fromEntries(
                needs.map(([key, { format }]) => {
                  const value = given[key]?.trim() ?? ''
                  return [key, format === 'time' ? new Date(value).toISOString() : value]
                }),
              ),
            }),
      })
      .then(() => onCreated())
      .catch((e) => {
        setError(e instanceof Error ? e.message : String(e))
        setSaving(false)
      })
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onClose()
      }}
    >
      <DialogContent className="flex max-h-[min(680px,calc(100dvh-2rem))] w-full max-w-lg flex-col gap-4 overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New trigger</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="trigger-event">When this happens</Label>
            <EventPicker
              id="trigger-event"
              value={event}
              onChange={(next) => {
                setEvent(next)
                setSourceRef('')
                setGiven({})
              }}
            />
          </div>

          {needs.map(([key, { format, help }]) => (
            <div key={key} className="flex flex-col gap-1.5">
              <Label htmlFor={`trigger-${key}`}>
                {format === 'time' ? 'When' : help.replace(/\.$/, '')}
              </Label>
              <Input
                id={`trigger-${key}`}
                type={format === 'time' ? 'datetime-local' : 'text'}
                placeholder={format === 'duration' ? '30m, 2h or 1d' : undefined}
                value={given[key] ?? ''}
                onChange={(e) => setGiven({ ...given, [key]: e.target.value })}
              />
            </div>
          ))}

          {sourceKind && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="trigger-source-kind">On</Label>
              <div className="grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
                <Select
                  items={Object.fromEntries(
                    sources.map((kind) => [kind, sourceLabel(kind, entry)]),
                  )}
                  value={sourceKind}
                  onValueChange={(v) => {
                    if (!v) return
                    setChosenSource(v)
                    setSourceRef('')
                  }}
                >
                  <SelectTrigger id="trigger-source-kind" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {sources.map((kind) => (
                      <SelectItem key={kind} value={kind}>
                        {sourceLabel(kind, entry)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {sourceKind === 'relationship' && (
                  <Select
                    items={RELATIONSHIP_REFS}
                    value={relRef}
                    onValueChange={(v) => v && setRelRef(v)}
                  >
                    <SelectTrigger className="w-full" aria-label="Which subtasks">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(RELATIONSHIP_REFS).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {picksSource && (
                  <TargetPicker kind={sourceKind} value={sourceRef} onChange={setSourceRef} />
                )}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="trigger-subscriber-kind">Tell</Label>
            <div className="grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
              <Select
                items={SUBSCRIBER_KINDS}
                value={subscriberKind}
                onValueChange={(v) => {
                  if (!v) return
                  setSubscriberKind(v)
                  setSubscriberId('')
                }}
              >
                <SelectTrigger id="trigger-subscriber-kind" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(SUBSCRIBER_KINDS) as SubscriberKind[]).map((kind) => (
                    <SelectItem key={kind} value={kind}>
                      {SUBSCRIBER_KINDS[kind]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <TargetPicker kind={subscriberKind} value={subscriberId} onChange={setSubscriberId} />
            </div>
          </div>

          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1.5 type-primary font-medium">How</legend>
            <DeliveryRow
              title="Message in the session"
              help="An agent that sleeps reads it when it next works."
              checked={nudge}
              onChange={setNudge}
            />
            <DeliveryRow
              title="Notification to your phone"
              help="Uses the ntfy topic under Settings, Notifications."
              checked={notify}
              onChange={setNotify}
            />
          </fieldset>

          {error && <InlineError>{error}</InlineError>}
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!canCreate}
            pending={saving}
            pendingLabel="Creating…"
            onClick={create}
          >
            Create trigger
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function EventPicker({
  id,
  value,
  onChange,
}: {
  id: string
  value: string
  onChange: (event: string) => void
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const items = EVENT_NAMES.filter((name) => {
    const text = `${eventSentence(name)} ${familyOf(name)}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
  return (
    <Combobox
      id={id}
      label="Choose an event"
      searchLabel="Search events"
      items={items}
      value={value}
      onValueChange={(next) => next && onChange(next)}
      renderItem={(name) => (
        <ComboboxOption detail={familyOf(name)}>{eventSentence(name)}</ComboboxOption>
      )}
      query={query}
      onQueryChange={setQuery}
      open={open}
      onOpenChange={setOpen}
      empty="No events."
      noMatch={(typed) => `No event matches “${typed}”.`}
    />
  )
}

function DeliveryRow({
  title,
  help,
  checked,
  onChange,
}: {
  title: string
  help: string
  checked: boolean
  onChange: (checked: boolean) => void
}): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="type-primary text-foreground">{title}</div>
        <div className="type-secondary text-pretty text-muted-foreground">{help}</div>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={title} />
    </div>
  )
}
