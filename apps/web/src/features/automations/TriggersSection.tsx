import { useCommands, useCurrentPrincipal } from '@podium/client-core/react'
import type { SubscriptionModel } from '@podium/client-graph/models'
import { mySubscriptions } from '@podium/client-graph/workflow-views'
import { Bell, Check, Plus, Trash2 } from 'lucide-react'
import type { JSX } from 'react'
import { useCallback, useState } from 'react'
import { useWorklistPool, useWorklistPoolProjection } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { IconButton } from '@/components/ui/icon-button'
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

/** The event-subscription kinds a trigger can match. Mirrors the steward's
 *  subscription-event vocabulary (issue lifecycle + session state). */
const TRIGGER_EVENTS = [
  { value: 'issue.closed', label: 'Task is closed' },
  { value: 'issue.stage_changed:review', label: 'Task moves to review' },
  { value: 'issue.needs_human', label: 'Task needs a person' },
  { value: 'session.finished', label: 'Session finishes' },
  { value: 'session.errored', label: 'Session fails' },
  { value: 'session.waiting', label: 'Session waits for input' },
] as const

const EVENT_LABELS: Record<string, string> = Object.fromEntries(
  TRIGGER_EVENTS.map((e) => [e.value, e.label]),
)

/** Relationship source refs — dynamic sets resolved against the subscriber's own
 *  subtree at match time (no explicit id needed). */
const RELATIONSHIP_REFS: Record<string, string> = {
  'my-children': 'Its direct subtasks',
  'my-subtree': 'Everything below it',
}

const SOURCE_KINDS: Record<SourceKind, string> = {
  relationship: 'Its subtasks',
  issue: 'A task',
  session: 'A session',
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

type SourceKind = 'relationship' | 'issue' | 'session'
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
  const [event, setEvent] = useState<string>(TRIGGER_EVENTS[0].value)
  const [sourceKind, setSourceKind] = useState<SourceKind>('relationship')
  const [relRef, setRelRef] = useState('my-children')
  const [sourceRef, setSourceRef] = useState('')
  const [subscriberKind, setSubscriberKind] = useState<SubscriberKind>('issue')
  const [subscriberId, setSubscriberId] = useState('')
  const [nudge, setNudge] = useState(true)
  const [notify, setNotify] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const ref = sourceKind === 'relationship' ? relRef : sourceRef
  const canCreate = ref !== '' && subscriberId !== '' && (nudge || notify) && !saving

  const create = (): void => {
    if (!canCreate) return
    setSaving(true)
    setError('')
    trpc.issues.subscriptionAdd
      .mutate({
        event,
        source: { kind: sourceKind, ref },
        subscriber: { kind: subscriberKind, id: subscriberId },
        deliver: { nudge, notify },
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
            <Select items={EVENT_LABELS} value={event} onValueChange={(v) => v && setEvent(v)}>
              <SelectTrigger id="trigger-event" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TRIGGER_EVENTS.map((e) => (
                  <SelectItem key={e.value} value={e.value}>
                    {e.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="trigger-source-kind">On</Label>
            <div className="grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
              <Select
                items={SOURCE_KINDS}
                value={sourceKind}
                onValueChange={(v) => {
                  if (!v) return
                  setSourceKind(v)
                  setSourceRef('')
                }}
              >
                <SelectTrigger id="trigger-source-kind" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(SOURCE_KINDS) as SourceKind[]).map((kind) => (
                    <SelectItem key={kind} value={kind}>
                      {SOURCE_KINDS[kind]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {sourceKind === 'relationship' ? (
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
              ) : (
                <TargetPicker kind={sourceKind} value={sourceRef} onChange={setSourceRef} />
              )}
            </div>
          </div>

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
              help="Wakes the agent with a message."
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
