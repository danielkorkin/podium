import {
  AUTO,
  effortOptionsForModel,
  issueAgentLabel,
  type ModelChoice,
} from '@podium/client-core/agent-models'
import type {
  MentionedBranch,
  MentionedSession,
  MentionedTask,
} from '@podium/client-core/new-task-mentions'
import { useCommands } from '@podium/client-core/react'
import type { SessionView } from '@podium/client-core/session-values'
import { sessionDisplayName } from '@podium/client-core/values'
import type { MobxPool, SessionModel } from '@podium/client-graph'
import { referenceView } from '@podium/client-graph/issue-reference'
import { omitGone } from '@podium/client-graph/lookup'
import { findPromptMentions, ISSUE_STATUS_LABELS, type MachineId } from '@podium/model/browser'
import { anyRefMatcher, parseAnyRef } from '@podium/protocol'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { readSessions } from '@/app/command-launch-readers'
import { useWorklistPoolProjection } from '@/app/store-worklist-pool'
import { useChatMentions } from '@/features/chat/use-chat-context'
import {
  getKnownRefPrefixesVersion,
  isKnownRefPrefix,
  subscribeKnownRefPrefixes,
} from '@/lib/markdown-references'
import type { RefFacts } from '@/lib/mentions/mention-chip'
import {
  type MentionOption,
  type MentionSources,
  mentionOptions,
  mentionScore,
} from '@/lib/mentions/mention-options'

const NO_OPTIONS: readonly MentionOption[] = []
const NO_SESSIONS: readonly SessionView[] = []
const NO_BRANCHES: readonly MentionedBranch[] = []

interface Found {
  readonly tasks: readonly MentionedTask[]
  readonly sessions: readonly MentionedSession[]
  readonly facts: readonly (readonly [ref: string, facts: RefFacts])[]
}
const NOTHING: Found = { tasks: [], sessions: [], facts: [] }

const isPending = (value: unknown): value is symbol => typeof value === 'symbol'

function readTask(pool: MobxPool, ref: string, whole: boolean) {
  const model = referenceView(pool).read(ref)
  if (!model || isPending(model) || !model.issueId || model.availability === 'deleted') return null
  const facts: RefFacts = {
    kind: 'issue',
    status: model.status,
    ...(model.title ? { title: model.title } : {}),
  }
  const task: MentionedTask = {
    ref,
    ...(model.title ? { title: model.title } : {}),
    ...(model.status ? { status: ISSUE_STATUS_LABELS[model.status] } : {}),
  }
  if (!whole) return { facts, task }
  // The shared task model: reading the description here also brings it to this device.
  const issue = pool.issueObject(model.issueId)
  const { description, branch, worktreePath } = issue
  return {
    facts,
    task: {
      ...task,
      ...(typeof description === 'string' && description.trim() ? { description } : {}),
      ...(typeof branch === 'string' && branch ? { branch } : {}),
      ...(typeof worktreePath === 'string' && worktreePath ? { worktree: worktreePath } : {}),
    },
  }
}

function readSession(pool: MobxPool, ref: string) {
  const id = pool.queries.sessionReferenceId(ref)
  const row = id ? omitGone(pool.row('session', id)) : undefined
  if (!id || !row || isPending(row)) return null
  const session = pool.sessionObject(id)
  const view = session as unknown as SessionView
  const name = sessionDisplayName(view)
  const task = view.issueId ? pool.issueObject(view.issueId).displayRef : undefined
  return {
    facts: { kind: 'session', title: name, agentKind: view.agentKind } satisfies RefFacts,
    session: {
      ref,
      sessionId: id,
      name,
      harness: view.agentKind,
      status: standing(session),
      cwd: view.cwd,
      ...(view.model ? { model: view.model } : {}),
      ...(typeof task === 'string' && task ? { task } : {}),
    } satisfies MentionedSession,
  }
}

const standing = (session: Pick<SessionModel, 'standingLabel'>): string =>
  session.standingLabel.toLowerCase()

/** A value that keeps its identity while it says the same. */
function useSame<T>(value: T): T {
  const key = JSON.stringify(value)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key is the value
  return useMemo(() => value, [key])
}

/** The refs of registered projects in the words themselves: `GPT-6` is no task, and a mention's
 *  own label names none. */
function refsIn(text: string): string[] {
  let words = ''
  let at = 0
  for (const { start, end } of findPromptMentions(text)) {
    words += `${text.slice(at, start)} `
    at = end
  }
  words += text.slice(at)
  const found = [...words.matchAll(anyRefMatcher())]
  return [...new Set(found.filter((m) => isKnownRefPrefix(m[1] ?? '')).map((m) => m[0]))]
}

/**
 * WHAT THE NEW TASK BOX CAN MENTION (POD-280), and what is known of what it does mention. Tasks
 * and sessions come from the synced records, models from the selected machine's own list, and
 * branches from its checkout, asked for once when the menu first opens there.
 */
export function useTaskMentions({
  text,
  query,
  agent,
  model,
  models,
  harnesses,
  checkout,
  machineId,
}: {
  text: string
  /** What is typed after an open `@`; null while there is none. */
  query: string | null
  /** What the launch runs now. */
  agent: string
  model: string
  /** Every harness's models, as the selected machine reports them. */
  models: Readonly<Record<string, readonly ModelChoice[] | undefined>>
  /** The harnesses to offer, and in a word or two why one cannot start here. */
  harnesses: readonly { readonly kind: string; readonly hint?: string }[]
  checkout:
    | {
        path: string
        branch?: string | undefined
        worktrees: readonly { path: string; branch?: string | undefined }[]
      }
    | undefined
  machineId: MachineId | undefined
}): {
  /** The rows for what is typed now, which may be a letter ahead of the last render. */
  options: (query: string) => readonly MentionOption[]
  refs: ReadonlyMap<string, RefFacts>
  tasks: readonly MentionedTask[]
  sessions: readonly MentionedSession[]
  branches: readonly MentionedBranch[]
} {
  const open = query !== null
  const offeredTasks = useChatMentions(query)
  // The projects can arrive after the draft that names their tasks.
  useSyncExternalStore(subscribeKnownRefPrefixes, getKnownRefPrefixesVersion)
  const named = useSame(refsIn(text))
  const offered = useSame(offeredTasks.map(({ label }) => label))

  const read = useCallback(
    (pool: MobxPool): Found => {
      const tasks: MentionedTask[] = []
      const sessions: MentionedSession[] = []
      const facts: [string, RefFacts][] = []
      for (const ref of new Set([...named, ...offered])) {
        const whole = named.includes(ref)
        if (parseAnyRef(ref)?.kind === 'session') {
          const found = readSession(pool, ref)
          if (!found) continue
          facts.push([ref, found.facts])
          if (whole) sessions.push(found.session)
        } else {
          const found = readTask(pool, ref, whole)
          if (!found) continue
          facts.push([ref, found.facts])
          if (whole) tasks.push(found.task)
        }
      }
      return { tasks, sessions, facts }
    },
    [named, offered],
  )
  const found = useSame(useWorklistPoolProjection(read, NOTHING))
  const known = useMemo(() => new Map(found.facts), [found])
  const refs = useSame(named.filter((ref) => known.has(ref)).map((ref) => [ref, known.get(ref)!]))
  const shownRefs = useMemo(() => new Map(refs as [string, RefFacts][]), [refs])

  const readRunning = useCallback(
    (pool: MobxPool) => {
      const rows = open ? readSessions(pool) : undefined
      if (!rows || isPending(rows)) return NO_SESSIONS
      return (
        rows
          .filter(
            (row) =>
              (row.status === 'live' || row.status === 'starting') &&
              row.agentKind !== 'shell' &&
              !row.role &&
              row.displayRef,
          )
          // Newest first, which nothing an agent does can reorder under the arrow keys.
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      )
    },
    [open],
  )
  const running = useWorklistPoolProjection(readRunning, NO_SESSIONS, open)

  const branches = useBranches(checkout, machineId, open)

  const options = useMemo(() => {
    if (query === null) return () => NO_OPTIONS
    // The launch's own first, and one that cannot start here last.
    const place = ({ kind, hint }: (typeof harnesses)[number]): number =>
      kind === agent ? 0 : hint ? 2 : 1
    const offeredHarnesses = [...harnesses].sort((a, b) => place(a) - place(b))
    const levels =
      model === AUTO
        ? [...new Set((models[agent] ?? []).flatMap(({ efforts }) => efforts ?? []))].filter(
            (effort) => effort !== AUTO,
          )
        : effortOptionsForModel(agent, model, models[agent])
            .map(({ value }) => value)
            .filter((effort) => effort !== AUTO)
    const sources: Omit<MentionSources, 'tasks'> = {
      harnesses: offeredHarnesses.map((harness) => ({
        ...harness,
        label: issueAgentLabel(harness.kind),
        models: models[harness.kind] ?? [],
      })),
      efforts: levels,
      sessions: running.map((row) => ({
        ref: row.displayRef!,
        facts: { kind: 'session', title: sessionDisplayName(row), agentKind: row.agentKind },
      })),
      branches: branches.map(({ name, worktree }) => ({
        name,
        ...(worktree && worktree !== checkout?.path ? { detail: 'has a worktree' } : {}),
      })),
    }
    const tasks = offered.map((ref) => ({
      ref,
      facts: known.get(ref) ?? { kind: 'issue' as const },
    }))
    return (typed: string) =>
      mentionOptions(typed, {
        ...sources,
        // These tasks answer `query`; for newer words keep only those that still match.
        tasks:
          typed === query
            ? tasks
            : tasks.filter(({ ref, facts }) => mentionScore(typed, ref, facts.title) !== null),
      })
  }, [query, agent, model, models, harnesses, offered, known, running, branches, checkout?.path])

  return {
    options,
    refs: shownRefs,
    tasks: found.tasks,
    sessions: found.sessions,
    branches,
  }
}

/** What the synced checkout knows at once, and the machine's full list when it answers. */
function useBranches(
  checkout: Parameters<typeof useTaskMentions>[0]['checkout'],
  machineId: MachineId | undefined,
  open: boolean,
): readonly MentionedBranch[] {
  const github = useCommands().github as ReturnType<typeof useCommands>['github'] | undefined
  const root = checkout?.path
  const place = root && machineId ? `${machineId}:${root}` : undefined
  const [answer, setAnswer] = useState<{ place: string; rows: readonly MentionedBranch[] }>()
  const [asked, setAsked] = useState<string>()
  useEffect(() => {
    if (open && place) setAsked(place)
  }, [open, place])
  useEffect(() => {
    if (!asked || asked !== place || !root || !machineId || !github?.branches) return
    const stop = new AbortController()
    github.branches({ machineId, root, signal: stop.signal }).then(
      ({ branches }) => {
        if (stop.signal.aborted) return
        setAnswer({
          place: asked,
          rows: branches.map(({ name, worktreePath }) => ({
            name,
            ...(worktreePath ? { worktree: worktreePath } : {}),
          })),
        })
      },
      // Offline, or an older machine: the synced branches below still stand.
      () => {},
    )
    return () => stop.abort()
  }, [asked, place, root, machineId, github])
  const synced = useSame(
    checkout
      ? [checkout, ...checkout.worktrees].flatMap(({ path, branch }) =>
          branch?.trim() ? [{ name: branch.trim(), worktree: path }] : [],
        )
      : [],
  )
  return useMemo(() => {
    const rows = answer?.place === place && answer ? answer.rows : NO_BRANCHES
    const names = new Set(rows.map(({ name }) => name))
    return [...synced.filter(({ name }) => !names.has(name)), ...rows]
  }, [answer, place, synced])
}
