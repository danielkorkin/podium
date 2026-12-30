/**
 * PODIUM_E2E_BASELINE=1: a populated workspace for design review and screenshots.
 *
 * Every project, task, person and message here is invented. Agents are the stand-in
 * terminal (`baseline-agent.ts`), and their states and chats are written through the same
 * server paths a daemon uses. Run it with a throwaway HOME so discovery finds nothing real:
 * see docs in the header of `serve-harness.ts`.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  type AgentKind,
  type AgentRuntimeState,
  firstAdminMemberId,
  type MachineId,
  type SessionId,
} from '@podium/model'
import { inProcessMachinePrincipal } from '../../apps/server/src/live/gateway/daemon-mux'
import { agentStateNow, newForm } from '../../apps/server/src/test-support/agent-state-body'
import type { startServer } from '../../apps/server/src/test-support/enrolled-server'
import { applySessionAgentState } from '../../apps/server/src/test-support/machine-reports'
import { nameSessionRow } from '../../apps/server/src/test-support/session-name'
import type { BaselineStory } from './baseline-agent'

/** cwd -> story file for the next session started there; read by the harness's `launch`. */
export const baselineStories = new Map<string, string>()

type Server = Awaited<ReturnType<typeof startServer>>

export const BASELINE_REPOS = ['harbor-checkout', 'tidewater-docs', 'lantern-mobile'] as const

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', ['-c', 'user.email=casey@example.com', '-c', 'user.name=Casey', ...args], {
    cwd,
    stdio: 'ignore',
  })
}
const put = (root: string, path: string, body: string): void => {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, body)
}

const SLUGS = ['idempotency-key', 'outage-fallback', 'late-receipts', 'retry-status']
/** Every folder an agent starts in, already trusted, so no trust notice covers the chat. */
const trusted = (root: string): Record<string, unknown> =>
  Object.fromEntries(
    BASELINE_REPOS.flatMap((name) => {
      const repo = join(root, name)
      return [
        repo,
        ...[...SLUGS, 'self-hosting', 'offline-passes'].map((slug) =>
          join(repo, '.worktrees', slug),
        ),
      ]
    }).map((path) => [path, { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true }]),
  )

const RETRY = `import { randomUUID } from 'node:crypto'
import { charge } from './provider'

export async function retryCharge(order: Order, attempts = 3) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const key = randomUUID()
    const result = await charge(order, key)
    if (result.ok) return result
  }
  throw new Error('charge failed')
}
`

export function createBaselineRepos(root: string): string[] {
  const home = process.env.HOME
  if (!home || !/^(\/private)?\/tmp\//.test(home))
    throw new Error('the baseline fixture needs a throwaway HOME under /tmp')
  writeFileSync(
    join(home, '.claude.json'),
    JSON.stringify({ hasCompletedOnboarding: true, projects: trusted(root) }),
  )
  return BASELINE_REPOS.map((name) => {
    const path = join(root, name)
    rmSync(path, { recursive: true, force: true })
    mkdirSync(path, { recursive: true })
    git(path, 'init', '-q', '-b', 'main')
    put(path, 'README.md', `# ${name}\n\nAn invented project for design review.\n`)
    put(path, 'package.json', `${JSON.stringify({ name, version: '1.4.0' }, null, 2)}\n`)
    put(path, 'src/checkout/retry.ts', RETRY)
    put(path, 'src/checkout/provider.ts', 'export const charge = async () => ({ ok: true })\n')
    put(path, 'src/checkout/retry.test.ts', "test('retries reuse the key', () => {})\n")
    put(path, 'src/orders/list.ts', 'export const orders = []\n')
    put(path, 'docs/runbook.md', '# Runbook\n\nHow to replay a failed payment.\n')
    git(path, 'add', '.')
    git(path, 'commit', '-q', '-m', 'Initial import')
    return path
  })
}

function worktree(repo: string, slug: string): { path: string; branch: string } {
  const path = join(repo, '.worktrees', slug)
  const branch = `issue/${slug}`
  git(repo, 'worktree', 'add', '-q', path, '-b', branch)
  put(
    path,
    'src/checkout/retry.ts',
    RETRY.replace('randomUUID()', 'idempotencyKeyFor(order.id, group)').replace(
      "import { randomUUID } from 'node:crypto'",
      "import { idempotencyKeyFor } from './idempotency'",
    ),
  )
  put(path, 'src/checkout/idempotency.ts', 'export const idempotencyKeyFor = String\n')
  git(path, 'add', '.')
  git(path, 'commit', '-q', '-m', 'Reuse one idempotency key per charge group')
  put(path, 'src/checkout/provider.ts', 'export const charge = async () => ({ ok: true, ms: 0 })\n')
  put(path, 'docs/retry-notes.md', '# Notes\n\nTimeouts are retried with the same key.\n')
  return { path, branch }
}

const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString()

interface Say {
  who: 'user' | 'assistant'
  text?: string
  tool?: { name: string; input: Record<string, unknown>; result: string }
}

function transcript(says: readonly Say[], startMinutesAgo: number): string {
  const rows: unknown[] = []
  says.forEach((say, i) => {
    const timestamp = ago(startMinutesAgo - i)
    if (say.who === 'user') {
      rows.push({
        type: 'user',
        uuid: `u${i}`,
        timestamp,
        message: { role: 'user', content: say.text },
      })
      return
    }
    const content: unknown[] = []
    if (say.text) content.push({ type: 'text', text: say.text })
    if (say.tool)
      content.push({ type: 'tool_use', id: `t${i}`, name: say.tool.name, input: say.tool.input })
    rows.push({
      type: 'assistant',
      uuid: `a${i}`,
      timestamp,
      message: {
        role: 'assistant',
        model: 'claude-opus-5-6',
        stop_reason: say.tool ? 'tool_use' : 'end_turn',
        content,
        usage: { input_tokens: 41_000 + i * 900, output_tokens: 600 },
      },
    })
    if (say.tool)
      rows.push({
        type: 'user',
        uuid: `r${i}`,
        timestamp,
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: say.tool.result }],
        },
      })
  })
  let parentUuid: string | null = null
  const linked = rows.map((row) => {
    const next = { parentUuid, ...(row as { uuid: string }) }
    parentUuid = next.uuid
    return JSON.stringify(next)
  })
  return `${linked.join('\n')}\n`
}

const WORK: readonly Say[] = [
  {
    who: 'user',
    text: 'Make the checkout retry safe when the payment provider times out. Customers were charged twice last week.',
  },
  { who: 'assistant', text: "I'll look at how the retry is scheduled before changing it." },
  {
    who: 'assistant',
    tool: { name: 'Read', input: { file_path: 'src/checkout/retry.ts' }, result: RETRY },
  },
  {
    who: 'assistant',
    text: 'Each attempt creates a new idempotency key, so the provider treats a retry as a second purchase. I will derive one key per order and reuse it.',
    tool: {
      name: 'Edit',
      input: {
        file_path: 'src/checkout/retry.ts',
        old_string: 'const key = randomUUID()',
        new_string: 'const key = idempotencyKeyFor(order.id, group)',
      },
      result: 'The file src/checkout/retry.ts has been updated.',
    },
  },
  {
    who: 'assistant',
    tool: {
      name: 'Bash',
      input: { command: 'bun test src/checkout', description: 'Run the checkout tests' },
      result: '42 pass\n1 fail\n\nretries reuse the first idempotency key',
    },
  },
  {
    who: 'assistant',
    text: [
      'The retry now reuses one key for every attempt on the same order.',
      '',
      '**What changed**',
      '',
      '- `src/checkout/retry.ts` derives the key from the order and the charge group',
      '- `src/checkout/idempotency.ts` is new and holds that function',
      '',
      '| Case | Before | After |',
      '| --- | --- | --- |',
      '| Provider times out once | 2 charges | 1 charge |',
      '| Customer retries by hand | 2 charges | 2 charges |',
      '',
      'One test still fails because it expects a new key on each attempt.',
    ].join('\n'),
  },
]

interface Seat {
  name: string
  kind?: AgentKind
  state: Omit<AgentRuntimeState, 'since' | 'nativeSubagentCount'>
  minutes: number
  says?: readonly Say[]
  /** What the operator asked, in place of the story's own first message. */
  asked?: string
  /** Hook payloads that end the story; a finished turn when absent. */
  ending?: Record<string, unknown>[]
  offer?: { message: string; actions: { label: string; prompt: string; input?: boolean }[] }
  hibernate?: boolean
}

export async function seedBaseline(
  server: Server,
  machineId: MachineId,
  stateDir: string,
  repos: readonly string[],
): Promise<void> {
  const { registry } = server
  const issues = registry.services.issues
  const writer = issues.reports.store.serverWriter
  const principal = inProcessMachinePrincipal(machineId)
  const [checkout, docs, mobile] = repos as [string, string, string]
  let serial = 0

  const task = async (
    repoPath: string,
    title: string,
    input: Partial<Parameters<typeof issues.crud.create>[1]> = {},
    patch: Parameters<typeof issues.crud.update>[2] = {},
    slug?: string,
  ) => {
    // The server files its own notices while this runs, and may take the number first.
    const make = async () =>
      await issues.crud.create(writer, { repoPath, title, startNow: false, ...input })
    const row = await make().catch(make)
    const place = slug ? worktree(repoPath, slug) : undefined
    const full = { ...patch, ...(place ? { worktreePath: place.path, branch: place.branch } : {}) }
    if (Object.keys(full).length > 0) await issues.crud.update(writer, row.id, full)
    return { id: row.id, cwd: place?.path ?? repoPath }
  }

  const seat = async (on: Awaited<ReturnType<typeof task>>, s: Seat): Promise<SessionId> => {
    let sessionId: SessionId | undefined
    let last: unknown
    if (s.says) {
      const path = join(stateDir, `baseline-story-${++serial}.json`)
      const story: BaselineStory = {
        rows: transcript(
          s.asked ? [{ who: 'user', text: s.asked }, ...s.says.slice(1)] : s.says,
          s.minutes + s.says.length,
        ),
        ending: s.ending ?? [{ hook_event_name: 'Stop' }],
      }
      writeFileSync(path, JSON.stringify(story))
      baselineStories.set(on.cwd, path)
    }
    // The machine's inventory lands after the daemon starts; wait for it.
    for (let i = 0; i < 80 && !sessionId; i++) {
      try {
        sessionId = (
          await registry.live.sessions.createSession({
            agentKind: s.kind ?? 'claude-code',
            cwd: on.cwd,
            issueId: on.id,
            machineId,
          })
        ).sessionId
      } catch (err) {
        last = err
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
    }
    if (!sessionId) throw new Error(`baseline fixture: could not start a session: ${String(last)}`)
    await nameSessionRow(registry, { sessionId, name: s.name })
    for (let i = 0; i < 80; i++) {
      if (registry.live.sessions.sessions.get(sessionId)?.status === 'live') break
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    // Let the agent's own hooks report first, then age the state so times look lived-in.
    if (s.says) await new Promise((resolve) => setTimeout(resolve, 900))
    const reported = s.says ? await agentStateNow(registry.sessionStore, sessionId) : undefined
    const state =
      reported && reported.state !== 'unknown'
        ? reported
        : newForm({ ...s.state, nativeSubagentCount: 0, since: ago(s.minutes) })
    await applySessionAgentState(registry, principal.machine, {
      sessionId,
      state: { ...state, since: ago(s.minutes) },
      observedAt: new Date().toISOString(),
    })
    baselineStories.delete(on.cwd)
    if (s.offer)
      await registry.services.sessionColumns.setOffer(
        registry.live.sessions.serverWriter,
        sessionId,
        { ...s.offer, createdAt: ago(s.minutes) },
      )
    if (s.hibernate) await registry.live.sessions.hibernateSession({ sessionId })
    return sessionId
  }

  // --- The epic: three phases, one agent in each state an operator has to tell apart.
  const epic = await task(checkout, 'Checkout that survives a provider outage', {
    description:
      'Customers can pay, retry and get a receipt even while the payment provider is failing.',
  })
  await issues.crud.update(writer, epic.id, { stage: 'in_progress' })
  const phase = async (title: string) =>
    await task(checkout, title, { type: 'phase', parentId: epic.id })
  const p3 = await phase('Roll out')
  const p2 = await phase('Build the retry path')
  const p1 = await phase('Find the failure modes')
  const child = (parent: { id: typeof epic.id }, title: string, description: string) => ({
    title,
    input: { parentId: parent.id, description },
  })
  const add = async (
    parent: typeof epic,
    title: string,
    description: string,
    stage: string,
    slug?: string,
  ) => {
    const c = child(parent, title, description)
    return await task(checkout, c.title, c.input, { stage }, slug)
  }

  const survey = await add(
    p1,
    'Provider timeout survey',
    'What the provider does when it is slow.',
    'in_progress',
  )
  await seat(survey, {
    name: 'Timeout survey',
    asked: 'Find out what the provider does when it is slow.',
    state: { phase: 'idle', idle: { kind: 'done' } },
    minutes: 190,
    says: WORK,
    hibernate: true,
  })
  await issues.crud.close(writer, survey.id, 'done')
  const audit = await add(
    p1,
    'Double charge audit',
    'Which orders were charged twice, and why.',
    'in_progress',
  )
  await issues.crud.close(writer, audit.id, 'done')

  const retry = await add(
    p2,
    'One idempotency key per order',
    'A retry can never charge a customer twice.',
    'in_progress',
    'idempotency-key',
  )
  await seat(retry, {
    name: 'Idempotent retry',
    ending: [{ hook_event_name: 'PreToolUse', tool_name: 'Bash' }],
    state: { phase: 'working' },
    minutes: 6,
    says: WORK,
  })
  const ask = await add(
    p2,
    'Fallback when the provider is down for longer than five minutes and the customer is still on the page',
    'What a customer sees during a long outage.',
    'in_progress',
    'outage-fallback',
  )
  await seat(ask, {
    name: 'Outage fallback',
    asked:
      'Decide what the customer sees when the provider is down for a long time, then build it.',
    ending: [
      {
        hook_event_name: 'PreToolUse',
        tool_name: 'AskUserQuestion',
        tool_input: {
          questions: [
            {
              header: 'Long outage',
              question: 'Should we hold the order or cancel it after five minutes?',
              options: [
                { label: 'Hold the order', description: 'Charge it when the provider returns.' },
                { label: 'Cancel it', description: 'Ask the customer to try again later.' },
              ],
            },
          ],
        },
      },
    ],
    state: {
      phase: 'needs_user',
      need: {
        kind: 'question',
        summary: 'Should we hold the order or cancel it after five minutes?',
      },
    },
    minutes: 14,
    says: [
      ...WORK.slice(0, 4),
      {
        who: 'assistant',
        text: 'Before I build the fallback I need one decision.\n\nShould we **hold the order** and charge it when the provider returns, or **cancel it** after five minutes and ask the customer to try again?',
      },
    ],
  })
  const receipts = await add(
    p2,
    'Receipt emails after a late charge',
    'Customers get one receipt, at the right time.',
    'in_progress',
    'late-receipts',
  )
  await seat(receipts, {
    name: 'Late receipts',
    asked: 'Send one receipt, after the charge has really gone through.',
    ending: [
      {
        hook_event_name: 'StopFailure',
        error: 'rate_limit',
        last_assistant_message: 'Too many requests. Try again in 12 minutes.',
      },
    ],
    state: {
      phase: 'errored',
      error: {
        class: 'rate_limit',
        retryable: true,
        detail: 'Too many requests. Try again in 12 minutes.',
      },
    },
    minutes: 23,
    says: WORK.slice(0, 5),
  })
  const review = await add(
    p2,
    'Retry status on the order page',
    'Support can see every attempt on an order.',
    'review',
    'retry-status',
  )
  await seat(review, {
    name: 'Retry status page',
    kind: 'codex',
    state: { phase: 'idle', idle: { kind: 'done' } },
    minutes: 41,
    offer: {
      message:
        'Retry status ready to merge\nAll 43 checkout tests pass. Judge the wording of the failed state.',
      actions: [
        { label: 'Merge', prompt: 'Merge it.' },
        { label: 'Open preview', prompt: 'Open a preview.' },
        { label: 'Send back', prompt: 'Change this: ', input: true },
      ],
    },
  })
  const flag = await add(
    p3,
    'Release flag for the new retry path',
    'Turn it on for 5% of orders first.',
    'backlog',
  )
  const watch = await add(
    p3,
    'Alert when retries climb',
    'Wake someone before customers notice.',
    'backlog',
  )
  // Nobody starts a decision: in backlog it waits for the operator all the same.
  await task(checkout, 'Keep the old checkout as a fallback?', {
    type: 'decision',
    parentId: p3.id,
    description: 'Dropping it halves the test time. Keeping it is safer until spring.',
  })
  // An agent that asked and was put off until later: it says so and counts for nobody.
  const wording = await add(
    p3,
    'Wording of the outage notice',
    'One sentence a tired customer understands.',
    'in_progress',
  )
  const putOff = await seat(wording, {
    name: 'Outage notice',
    kind: 'codex',
    state: { phase: 'idle', idle: { kind: 'question' } },
    minutes: 75,
  })
  await registry.live.sessions.setSnooze(registry.live.sessions.serverWriter, {
    userId: await firstAdminMemberId(registry.sessionStore),
    sessionId: putOff,
    until: null,
  })
  await issues.hierarchy.addDep(writer, flag.id, retry.id)
  await issues.hierarchy.addDep(writer, watch.id, flag.id)
  const lead = await seat(epic, {
    name: 'Checkout coordinator',
    asked:
      'Get checkout through a provider outage without double charges. Split the work and lead it.',
    state: { phase: 'idle', idle: { kind: 'done' } },
    minutes: 9,
    says: WORK,
  })
  await issues.crud.setCoordinator(writer, epic.id, lead)

  // --- Work outside the epic, across the other projects.
  const guide = await task(
    docs,
    'Self-hosting guide for first-time operators',
    { description: 'Someone new can install it in ten minutes.', priority: 1 },
    { stage: 'in_progress' },
    'self-hosting',
  )
  await seat(guide, {
    name: 'Self-hosting guide',
    asked: 'Write the self-hosting guide for someone who has never run a server.',
    ending: [{ hook_event_name: 'PreToolUse', tool_name: 'Bash' }],
    state: { phase: 'working' },
    minutes: 2,
    says: WORK,
  })
  await seat(guide, {
    name: 'Screenshot pass',
    kind: 'codex',
    state: { phase: 'idle', idle: { kind: 'done' } },
    minutes: 55,
  })
  await issues.crud.panelApply(writer, guide.id, {
    op: 'todo-add',
    text: 'Check the install steps on a clean machine',
  })
  await issues.crud.panelApply(writer, guide.id, { op: 'todo-add', text: 'Pick a cover image' })
  await issues.crud.panelApply(writer, guide.id, { op: 'todo-done', index: 1 })
  const perm = await task(
    mobile,
    'Offline boarding passes',
    { description: 'A pass opens with no signal.', priority: 0 },
    { stage: 'in_progress' },
    'offline-passes',
  )
  await seat(perm, {
    name: 'Offline passes',
    asked: 'Make boarding passes open with no signal. People get stuck at the gate.',
    ending: [
      {
        hook_event_name: 'PermissionRequest',
        tool_name: 'Bash',
        tool_input: { command: 'rm -rf ios/build && pod install', description: 'Reinstall pods' },
      },
    ],
    state: {
      phase: 'needs_user',
      need: {
        kind: 'permission',
        summary: 'Bash',
        ask: { toolName: 'Bash', detail: 'rm -rf ios/build && pod install' } as never,
      },
    },
    minutes: 3,
    says: WORK.slice(0, 5),
  })
  const extra: [string, string, string, number][] = [
    [mobile, 'Push notifications arrive twice after signing in on a second phone', 'planning', 1],
    [mobile, 'Gate change banner', 'backlog', 2],
    [mobile, 'Larger text on the seat map', 'backlog', 3],
    [docs, 'Broken links in the API reference', 'backlog', 2],
    [docs, 'Glossary', 'backlog', 4],
    [checkout, 'Currency rounding on refunds', 'planning', 1],
    [checkout, 'Bug: address form loses the postcode', 'backlog', 1],
    [checkout, 'Remove the old cart service', 'review', 3],
  ]
  for (const [repo, title, stage, priority] of extra)
    await task(repo, title, { priority, labels: title.startsWith('Bug') ? ['bug'] : [] }, { stage })
  for (const title of ['Search across all documents', 'Faster cold start', 'Dark map tiles']) {
    const done = await task(title.startsWith('Search') ? docs : mobile, title)
    await issues.crud.close(writer, done.id, 'done')
  }
  await task(checkout, 'Saved cards expire silently', {
    stage: 'proposed',
    origin: 'agent',
    description: 'Found while working on the retry path.',
  })
  for (const title of [
    'Tell customers when a receipt is late because the provider is still catching up',
    'Alert on a rising share of retries',
  ])
    await task(checkout, title, { stage: 'proposed', origin: 'agent', parentId: epic.id })
  // The stand-in agent installs no hooks, and the server files a task about it. Not our story.
  for (const row of await registry.sessionStore.issues.listIssueRows())
    if (row.title.endsWith('hooks unavailable'))
      await issues.crud.update(writer, row.id, { archived: true })
  // This host's real name must not reach a screenshot.
  await registry.sessionStore.machines.touchMachine(machineId, 'studio.example')
  console.log('[baseline] seeded')
}
