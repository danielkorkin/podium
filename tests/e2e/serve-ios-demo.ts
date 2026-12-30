/**
 * A PRIVATE DEMO SERVER FOR THE PHONE APP (POD-173): one self-hosted server and its real daemon,
 * filled with made-up tasks, agents and conversations, for simulator screenshots and design work.
 * Nothing is read from the person running it: the state, the home folder, the project and the
 * host name are the demo's own, and the agent programs are stand-ins that never call a provider.
 *
 * Run it from the repository root with an EMPTY environment, so no setting of a live Podium
 * reaches it:
 *
 *   ROOT=/tmp/podium-ios-demo
 *   mkdir -p "$ROOT/home"
 *   env -i HOME="$ROOT/home" PATH="$(dirname "$(command -v bun)"):/usr/bin:/bin" TMPDIR=/tmp \
 *     PODIUM_IOS_DEMO_ROOT="$ROOT" PORT=18970 \
 *     bun --conditions=@podium/source tests/e2e/serve-ios-demo.ts
 *
 * The app signs in over HTTPS only, so the server is also served at `https://localhost:18971`
 * (PORT + 1) with a certificate made on this computer and kept in `<root>-cert`. Trust it once in
 * the simulator: `xcrun simctl keychain <device> add-root-cert <root>-cert/cert.pem`. Then sign in
 * to `https://localhost:18971` as demo@example.com with `podium-demo`.
 * `PODIUM_IOS_DEMO_EMPTY=1` starts the same server with no tasks. `PODIUM_IOS_DEMO_AWAY=1` starts it with
 * away mode on and an Overseer's log; its stand-in never writes anything itself. The root is deleted and made
 * again at every start; SIGTERM stops the server, the daemon and the stand-in agents.
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest, type IncomingMessage } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { createRequire } from 'node:module'
import { connect } from 'node:net'
import { dirname, join, resolve } from 'node:path'

const root = resolve(process.env.PODIUM_IOS_DEMO_ROOT ?? '/tmp/podium-ios-demo')
if (!root.includes('podium-ios-demo'))
  throw new Error('serve-ios-demo: PODIUM_IOS_DEMO_ROOT must name a podium-ios-demo folder')
if (process.env.HOME !== join(root, 'home') || process.env.PODIUM_SESSION_ID)
  throw new Error('serve-ios-demo: start it with `env -i` and HOME=<root>/home (see the header)')
const PORT = Number(process.env.PORT ?? 18970)
const EMPTY = process.env.PODIUM_IOS_DEMO_EMPTY === '1'

// The computer's own name must not reach a screenshot. Before anything imports node:os.
createRequire(import.meta.url)('node:os').hostname = () => 'studio'

const stateDir = join(root, 'state')
const binDir = join(root, 'bin')
const project = join(root, 'src', 'aurora')
rmSync(root, { recursive: true, force: true })
for (const dir of [stateDir, binDir, project, join(root, 'home')])
  mkdirSync(dir, { recursive: true, mode: 0o700 })
Object.assign(process.env, {
  PODIUM_DEVELOPMENT: '1',
  PODIUM_INSTANCE: 'iosdemo',
  PODIUM_STATE_DIR: stateDir,
  PODIUM_AGENT_HOME: join(root, 'home'),
  PODIUM_NO_RELAY: '1',
  PODIUM_UPDATE_FEED_POLLING: 'off',
  ABDUCO_SOCKET_DIR: join(root, 'abduco'),
})
const { ensureInstanceStateIdentity } = await import('@podium/runtime/instance')
ensureInstanceStateIdentity()
writeFileSync(
  join(stateDir, 'config.json'),
  JSON.stringify({ mode: 'all-in-one', features: { 'podium-development': true } }),
)

// ── The stand-in programs and the project ────────────────────────────────────────────────────
for (const [name, version] of [
  ['claude', '2.1.300 (Claude Code)'],
  ['codex', 'codex-cli 0.162.1'],
] as const) {
  writeFileSync(join(binDir, name), `#!/bin/sh\necho '${version}'\n`)
  chmodSync(join(binDir, name), 0o755)
}
process.env.PATH = `${process.env.PATH}:${binDir}`

const terminalScreen = join(binDir, 'screen.sh')
writeFileSync(
  terminalScreen,
  `#!/bin/sh
printf '\\033[2J\\033[H'
printf '\\033[1m✻ Claude Code\\033[0m  \\033[2m~/src/aurora\\033[0m\\n\\n'
printf '> Fix the flaky refresh test\\n\\n'
printf '\\033[32m⏺\\033[0m Read src/auth/refresh.ts\\n  \\033[2m⎿ 84 lines\\033[0m\\n'
printf '\\033[32m⏺\\033[0m Update src/auth/refresh.ts\\n'
printf '  \\033[31m- const token = await rotate(old)\\033[0m\\n'
printf '  \\033[32m+ const token = await lock(() => rotate(old))\\033[0m\\n'
printf '\\033[32m⏺\\033[0m Bash(bun test auth)\\n  \\033[2m⎿ 14 pass, 0 fail\\033[0m\\n\\n'
printf 'Two tabs no longer race for the same token.\\n\\n> '
while :; do /bin/sleep 3600; done
`,
)
chmodSync(terminalScreen, 0o755)

const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.email=demo@example.com', '-c', 'user.name=Demo', '-C', project, ...args],
    { stdio: 'pipe' },
  )
const file = (path: string, text: string) => {
  mkdirSync(dirname(join(project, path)), { recursive: true })
  writeFileSync(join(project, path), text)
}
git('init', '-q', '-b', 'main')
file('README.md', '# Aurora\n\nA small notes app that syncs between your devices.\n')
file(
  'src/auth/refresh.ts',
  'export async function refresh(old: string) {\n  const token = await rotate(old)\n  return token\n}\n',
)
file('docs/sync.md', '# Sync\n\nEach device keeps a full copy and sends what changed.\n')
git('add', '.')
git('commit', '-q', '-m', 'Start Aurora')

// ── The server ───────────────────────────────────────────────────────────────────────────────
const { asUserId, firstAdminMemberId } = await import('@podium/model')
const { shellCommand } = await import('@podium/harness')
const { startServer } = await import('../../apps/server/src/test-support/enrolled-server')
const { openTestIdentity } = await import('../../apps/server/src/test-support/test-identity')
const { applySessionAgentState, reportToServer } = await import(
  '../../apps/server/src/test-support/machine-reports'
)
const { nameSessionRow } = await import('../../apps/server/src/test-support/session-name')
const { storeChatItems } = await import('../../apps/server/src/test-support/chat-items')
const { startDaemon } = await import('../../apps/daemon/src/daemon')
const { readOrCreateLocalMachineId } = await import('@podium/runtime/local-machine')
const { SessionStore } = await import('../../apps/server/src/store')

// The person exists before the first boot, as after setup.
{
  const store = await SessionStore.open(join(stateDir, 'podium.db'))
  const identity = await openTestIdentity(store)
  const owner = asUserId(await firstAdminMemberId(store))
  await identity.credentials.setEmail(owner, 'demo@example.com')
  await identity.credentials.setPassword(owner, 'podium-demo')
  await store.close()
}

const server = await startServer({
  port: PORT,
  host: '127.0.0.1',
  redirectPhoneRootToMobile: false,
})
const { registry } = server
const machineId = readOrCreateLocalMachineId()
const store = registry.sessionStore
const owner = asUserId(await firstAdminMemberId(store))
await registry.live.machines.changeAssignment(
  machineId,
  { server: true, agentExecution: true },
  'ios-demo',
)
await store.machines.setMachineOwner(machineId, owner)
await store.machines.renameMachine(machineId, 'Studio')
await store.repos.addRepo(project, machineId)

const now = Date.now()
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString()
const ahead = (hours: number) => new Date(now + hours * 3_600_000).toISOString()
await reportToServer(registry, machineId, 'machineQuota', {
  sampledAt: ago(0),
  agents: [
    {
      agent: 'claude-code',
      status: 'ok',
      account: { email: 'demo@example.com', plan: 'max' },
      windows: [
        { key: '5h', label: '5-hour', usedPercent: 62, resetsAt: ahead(1.7), windowMinutes: 300 },
        {
          key: 'weekly',
          label: 'Weekly',
          usedPercent: 41,
          resetsAt: ahead(70),
          windowMinutes: 10080,
        },
      ],
      fetchedAt: ago(0),
    },
    {
      agent: 'codex',
      status: 'ok',
      account: { email: 'demo@example.com', plan: 'plus' },
      windows: [
        {
          key: 'weekly',
          label: 'Weekly',
          usedPercent: 88,
          resetsAt: ahead(30),
          windowMinutes: 10080,
        },
      ],
      fetchedAt: ago(0),
    },
  ],
})

// A week of spending, read by the daemon from Claude Code's own transcript files.
if (!EMPTY) {
  const transcripts = join(root, 'home/.claude/projects/aurora')
  mkdirSync(transcripts, { recursive: true })
  const reply = (index: number, minutes: number, model: string, size: number) =>
    JSON.stringify({
      type: 'assistant',
      timestamp: ago(minutes),
      requestId: `demo-request-${index}`,
      message: {
        model,
        usage: {
          input_tokens: 9_000 * size,
          output_tokens: 26_000 * size,
          cache_read_input_tokens: 1_900_000 * size,
          cache_creation_input_tokens: 70_000 * size,
        },
      },
    })
  const lines = [3, 5, 2, 6, 4, 1, 3].flatMap((size, day) => [
    reply(day * 2, day * 1440 + 40, 'claude-opus-5-6', size),
    reply(day * 2 + 1, day * 1440 + 90, 'claude-sonnet-5-6', size * 2),
  ])
  writeFileSync(join(transcripts, 'demo-usage.jsonl'), `${lines.join('\n')}\n`)
}

const daemon = await startDaemon({
  serverUrl: `ws://127.0.0.1:${server.port}`,
  machineToken: server.machineToken,
  machineId,
  installCodexHooks: false,
  hooks: { port: 0, settingsDir: join(stateDir, 'hooks') },
  agentRelay: { port: 0 },
  discovery: { homeDir: join(root, 'home') },
  launch: () => shellCommand({ cmd: '/bin/sh', args: [terminalScreen], cwd: project }),
})

const { crud, hierarchy, reports } = registry.services.issues
const writer = reports.store.serverWriter
const sessions = registry.live.sessions

type State = Parameters<typeof applySessionAgentState>[2]['state']
type Item = Parameters<typeof storeChatItems>[2][number]

async function task(input: {
  title: string
  description: string
  stage?: 'proposed' | 'backlog' | 'planning' | 'in_progress' | 'review' | 'done'
  priority?: number
  parentId?: string
  labels?: string[]
  branch?: string
  state?: string
}) {
  const made = await crud.create(writer, {
    repoPath: project,
    title: input.title,
    description: input.description,
    startNow: false,
    priority: input.priority ?? 2,
    ownerUserId: owner,
    ...(input.parentId ? { parentId: input.parentId as never } : {}),
    ...(input.labels ? { labels: input.labels } : {}),
    ...(input.stage === 'proposed' ? { stage: 'proposed' as const, origin: 'agent' as const } : {}),
  })
  if (input.stage && input.stage !== 'proposed' && input.stage !== 'backlog') {
    if (input.stage === 'done') await crud.close(writer, made.id, 'done')
    else
      await crud.update(writer, made.id, {
        stage: input.stage,
        ...(input.branch ? { branch: input.branch } : {}),
      })
  }
  if (input.state) await crud.setState(writer, made.id, input.state)
  return made.id
}

async function agent(input: {
  issueId: string
  name: string
  kind?: 'claude-code' | 'codex'
  state: State
  items: Item[]
}) {
  let id: Awaited<ReturnType<typeof sessions.createSession>>['sessionId'] | undefined
  let last: unknown
  // The daemon reports its installed agent programs shortly after it starts.
  for (let attempt = 0; attempt < 80 && !id; attempt++) {
    try {
      id = (
        await sessions.createSession({
          agentKind: input.kind ?? 'claude-code',
          cwd: project,
          issueId: input.issueId as never,
          machineId,
          ownerUserId: owner,
        })
      ).sessionId
    } catch (error) {
      last = error
      await Bun.sleep(250)
    }
  }
  if (!id) throw new Error(`serve-ios-demo: could not start "${input.name}": ${String(last)}`)
  for (let i = 0; i < 80 && sessions.sessions.get(id)?.status !== 'live'; i++) await Bun.sleep(250)
  await nameSessionRow(registry, { sessionId: id, name: input.name })
  await storeChatItems(store, id, input.items)
  await applySessionAgentState(registry, machineId, { sessionId: id, state: input.state })
  return id
}

let n = 0
const said = (role: 'user' | 'assistant', minutes: number, text: string, answer = false): Item =>
  ({
    id: `demo-${++n}`,
    role,
    ts: ago(minutes),
    text,
    ...(role === 'user' ? { promptEntry: true } : {}),
    ...(answer ? { answer: true } : {}),
  }) as Item
const ran = (minutes: number, toolName: string, toolTitle: string, input: string, result: string) =>
  ({
    id: `demo-${++n}`,
    role: 'tool',
    ts: ago(minutes),
    text: '',
    toolName,
    toolTitle,
    toolInput: input,
    toolResult: result,
    toolUseId: `use-${n}`,
  }) as Item
const working = (minutes: number, nativeSubagentCount = 0): State => ({
  phase: 'working',
  since: ago(minutes),
  nativeSubagentCount,
})
const idle = (minutes: number, kind: 'done' | 'question' | 'approval'): State => ({
  phase: 'idle',
  since: ago(minutes),
  nativeSubagentCount: 0,
  idle: { kind },
})

const ids: Record<string, string> = {}
if (!EMPTY) {
  // One mission with every row state the deck draws.
  ids.mission = await task({
    title: 'Offline sync for notes',
    description:
      'Notes should open, save and search with no connection, then catch up on their own when the phone is back online.',
    stage: 'in_progress',
    priority: 1,
    branch: 'issue/1-offline-sync',
    state:
      'Storage and the change queue are in. Conflict handling is being written, and one question about deleted notes needs you.',
  })
  ids.queue = await task({
    title: 'Change queue on disk',
    description: 'Keep every edit on the device until the server has it.',
    stage: 'review',
    parentId: ids.mission,
    branch: 'issue/2-change-queue',
  })
  ids.conflicts = await task({
    title: 'Merge conflicting edits',
    description: 'Two devices can change the same note. Keep both edits.',
    stage: 'in_progress',
    parentId: ids.mission,
    branch: 'issue/3-merge-edits',
  })
  ids.search = await task({
    title: 'Search without a connection',
    description: 'Search the notes stored on the device.',
    parentId: ids.mission,
  })
  ids.storage = await task({
    title: 'Local note storage',
    description: 'Store notes in SQLite on the device.',
    stage: 'done',
    parentId: ids.mission,
  })
  await hierarchy.addDep(writer, ids.search, ids.conflicts)
  for (const [index, text] of [
    'Try editing a note in airplane mode',
    'Decide what happens to deleted notes',
    'Read the storage summary',
  ].entries()) {
    await crud.panelApply(writer, ids.mission, { op: 'todo-add', text })
    if (index === 2) await crud.panelApply(writer, ids.mission, { op: 'todo-done', index: 3 })
  }
  await crud.panelArtifactUpload(writer, ids.mission, {
    id: 'sync-plan',
    filename: 'sync-plan.md',
    dataBase64: Buffer.from(
      '# Sync plan\n\n1. Save on the device first\n2. Queue the change\n3. Send when online\n\n| Case | Result |\n| --- | --- |\n| Same note, two devices | Both edits kept |\n| Deleted on one | **Your decision** |\n',
    ).toString('base64'),
  })
  ids.login = await task({
    title: 'People are signed out at random',
    description: 'Two open tabs refresh the same token and one of them loses.',
    stage: 'in_progress',
    priority: 0,
    labels: ['bug'],
    branch: 'issue/6-sign-out',
  })
  ids.editor = await task({
    title: 'Faster editor for long notes',
    description: 'Typing lags in notes over 5,000 words.',
    stage: 'in_progress',
    labels: ['performance'],
  })
  ids.dark = await task({
    title: 'Dark mode for the settings page',
    description: 'The settings page is still white at night.',
    stage: 'review',
    branch: 'issue/8-dark-settings',
  })
  ids.importer = await task({
    title: 'Import notes from Markdown files',
    description: 'Drop a folder of .md files and get notes with their dates.',
    stage: 'planning',
  })
  await task({ title: 'Share a note by link', description: 'A read-only page anyone can open.' })
  await task({
    title: 'Weekly backup to a file',
    description: 'Export all notes on a schedule.',
    priority: 3,
  })
  ids.proposal = await task({
    title: 'Remove the old sync endpoint',
    description: 'Nothing calls it since the new queue. Removing it deletes 400 lines.',
    stage: 'proposed',
    priority: 3,
  })
  await task({
    title: 'Tests share one database file',
    description: 'Two test files fail when they run together. Give each its own file.',
    stage: 'proposed',
    labels: ['bug'],
  })
  await task({
    title: 'Upgrade the build tools',
    description: 'Builds are 40% faster.',
    stage: 'done',
  })

  ids.questionAgent = await agent({
    issueId: ids.mission,
    name: 'Sync coordinator',
    state: {
      phase: 'needs_user',
      since: ago(4),
      nativeSubagentCount: 0,
      need: { kind: 'question', summary: 'What should happen to a note deleted on one device?' },
    },
    items: [
      said('user', 95, 'Make notes work offline. Split it up and keep me posted.'),
      said(
        'assistant',
        92,
        'I split this into four tasks: storage, a change queue, merging edits, and search. Storage goes first because the rest depends on it.',
      ),
      ran(
        80,
        'Read',
        'Read the sync notes',
        'docs/sync.md',
        '# Sync\n\nEach device keeps a full copy.',
      ),
      ran(60, 'Bash', 'Run the storage tests', 'bun test storage', '31 pass\n0 fail'),
      said(
        'assistant',
        12,
        '## Where this stands\n\nStorage is done and the queue is ready for review.\n\n| Part | State |\n| --- | --- |\n| Storage | Done |\n| Change queue | Review |\n| Merging edits | Being written |\n\nOne case has no obvious answer: a note **deleted on one device** and **edited on another**.',
      ),
      {
        id: `demo-${++n}`,
        role: 'tool',
        ts: ago(4),
        text: '',
        toolName: 'AskUserQuestion',
        toolUseId: 'ask-1',
        toolInputJson: JSON.stringify({
          questions: [
            {
              question: 'What should happen to a note deleted on one device and edited on another?',
              header: 'Deleted notes',
              multiSelect: false,
              options: [
                { label: 'Keep the edit', description: 'The note comes back with the new text.' },
                {
                  label: 'Keep it deleted',
                  description: 'The edit goes to the trash for 30 days.',
                },
              ],
            },
          ],
        }),
      } as Item,
    ],
  })
  await crud.setNeedsHuman(
    writer,
    ids.mission,
    'What should happen to a note deleted on one device and edited on another?',
    { options: ['Keep the edit', 'Keep it deleted'], askedBy: ids.questionAgent as never },
  )
  await agent({
    issueId: ids.conflicts,
    name: 'Merge edits',
    kind: 'codex',
    state: working(17, 2),
    items: [
      said('user', 40, 'Merge two edits of the same note so nothing is lost.'),
      said('assistant', 38, 'I will merge by paragraph and keep both versions when they overlap.'),
      ran(18, 'Bash', 'Run the merge tests', 'bun test merge', '9 pass\n2 fail'),
    ],
  })
  ids.offerAgent = await agent({
    issueId: ids.queue,
    name: 'Change queue',
    state: idle(22, 'approval'),
    items: [
      said('user', 70, 'Keep every edit on disk until the server has it.'),
      ran(35, 'Edit', 'Write the queue', 'src/sync/queue.ts', 'Created'),
      ran(28, 'Bash', 'Run the queue tests', 'bun test queue', '22 pass\n0 fail'),
      said(
        'assistant',
        22,
        'The queue is finished. Edits survive a crash and are sent in order.\n\n```ts\nawait queue.add(change)\nawait queue.flush()\n```\n\n- 22 tests pass\n- A 10,000-edit queue drains in 1.8 seconds',
        true,
      ),
    ],
  })
  await registry.services.sessionColumns.setOffer(sessions.serverWriter, ids.offerAgent as never, {
    message:
      'Change queue ready to merge\nEdits survive a crash and are sent in order. 22 tests pass.',
    actions: [
      { label: 'Merge it', prompt: 'Merge the branch to main.' },
      { label: 'Send back', prompt: 'Do not merge yet. Address this feedback:', input: true },
    ],
    createdAt: ago(22),
  })
  ids.chatAgent = await agent({
    issueId: ids.login,
    name: 'Sign-out bug',
    state: working(6),
    items: [
      said('user', 31, 'People get signed out at random. Find out why and fix it.'),
      said('assistant', 29, 'I can reproduce it with two tabs open. Looking at the token refresh.'),
      ran(27, 'Read', 'Read the refresh code', 'src/auth/refresh.ts', '84 lines'),
      ran(20, 'Edit', 'Lock the refresh', 'src/auth/refresh.ts', 'Updated'),
      ran(9, 'Bash', 'Run the sign-in tests', 'bun test auth', '14 pass\n0 fail'),
      said(
        'assistant',
        6,
        'Both tabs asked for a new token at once, and the second request cancelled the first. They now take turns. I am checking Safari next.',
      ),
    ],
  })
  await agent({
    issueId: ids.editor,
    name: 'Editor speed',
    kind: 'codex',
    state: {
      phase: 'errored',
      since: ago(48),
      nativeSubagentCount: 0,
      error: { class: 'rate_limit', retryable: true },
    },
    items: [
      said('user', 75, 'Find out why typing lags in long notes.'),
      said('assistant', 50, 'Every key press lays out the whole note again.'),
    ],
  })
  await agent({
    issueId: ids.dark,
    name: 'Dark settings',
    state: idle(130, 'done'),
    items: [
      said('user', 170, 'Give the settings page a dark mode.'),
      said('assistant', 130, 'Done. The page now follows the system setting.', true),
    ],
  })
}

if (!EMPTY) {
  await store.notices.open({
    id: 'ntc_demo-mention',
    recipientUserId: owner,
    kind: 'mention',
    subjectKind: 'issue',
    subjectId: ids.dark,
    subjectAnchor: null,
    title: 'Sam mentioned you on AUR-8: Dark mode for the settings page',
    body: 'Can you check the contrast on the switches before this ships?',
    dedupeKey: 'demo-mention',
    createdAt: ago(55),
  } as Parameters<typeof store.notices.open>[0])
}

/** A synced row is written in a change-log commit, as the server writes it. */
const synced = (write: () => Promise<void>) => registry.services.away.writer.commit({ write })
if (!EMPTY) {
  // A menu in a terminal: only its own session can answer it.
  await synced(async () => {
    await store.interactions.insert({
      id: 'demo-permission',
      sessionId: ids.chatAgent as never,
      kind: 'permission',
      payload: { toolName: 'Bash', summary: 'bun run build' },
      source: 'hook',
      answerable: 'keystroke-emulated',
      fingerprint: 'demo-permission',
      askedAt: ago(5),
    } as unknown as Parameters<typeof store.interactions.insert>[0])
  })
}
if (!EMPTY && process.env.PODIUM_IOS_DEMO_AWAY === '1') {
  await synced(async () => {
    const run = await store.overseer.openOrGetRun(owner, ago(200))
    const log = (entry: Parameters<typeof store.overseer.append>[1], minutes: number) =>
      store.overseer.append(run, entry, ago(minutes))
    await log(
      { kind: 'moved', body: 'Started the change queue again after its tests passed.' },
      180,
    )
    await log({ kind: 'accepted', body: 'Took the recommended layout for the settings page.' }, 120)
    await log({ kind: 'noted', body: 'Storage is done. Merging edits is the last part.' }, 60)
    await log(
      {
        kind: 'blocked',
        state: 'open',
        body: 'What should happen to a note deleted on one device?',
        why: 'The agent has no recommendation, and this changes what people keep.',
        options: ['Keep the edit', 'Keep it deleted'],
        issueId: ids.mission as never,
      },
      20,
    )
    await store.settings.userPreferences.set(owner, 'away.enabled', true, ago(200))
  })
}

// ── HTTPS in front of it: as a home reverse proxy would be ───────────────────────────────────
const certDir = `${root}-cert`
const [key, cert] = [join(certDir, 'key.pem'), join(certDir, 'cert.pem')]
if (!existsSync(cert)) {
  mkdirSync(certDir, { recursive: true, mode: 0o700 })
  const config = join(certDir, 'openssl.cnf')
  writeFileSync(
    config,
    '[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=Podium iOS demo\n[ext]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,digitalSignature,keyCertSign\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost\n',
  )
  execFileSync(
    'openssl',
    // biome-ignore format: one flag and its value per pair
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365', '-config', config, '-keyout', key, '-out', cert],
    { stdio: 'pipe' },
  )
}
const forwarded = (request: IncomingMessage) => ({
  ...request.headers,
  'x-forwarded-proto': 'https',
  'x-forwarded-for': '127.0.0.1',
})
const https = createHttpsServer(
  { key: readFileSync(key), cert: readFileSync(cert) },
  (request, response) => {
    const upstream = httpRequest(
      {
        host: '127.0.0.1',
        port: server.port,
        method: request.method,
        path: request.url,
        headers: forwarded(request),
      },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.headers)
        answer.pipe(response)
      },
    )
    upstream.on('error', () => response.destroy())
    request.pipe(upstream)
  },
)
https.on('upgrade', (request, socket, head) => {
  const upstream = connect(server.port, '127.0.0.1', () => {
    const headers = Object.entries(forwarded(request)).map(([name, value]) => `${name}: ${value}`)
    upstream.write(`GET ${request.url} HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`)
    upstream.write(head)
    socket.pipe(upstream).pipe(socket)
  })
  for (const [one, other] of [
    [socket, upstream],
    [upstream, socket],
  ] as const) {
    one.on('error', () => other.destroy())
    one.on('close', () => other.destroy())
  }
})
https.listen(PORT + 1, '127.0.0.1')

writeFileSync(join(root, 'ids.json'), JSON.stringify(ids, null, 2))
writeFileSync(join(root, 'server.pid'), String(process.pid))
console.log(
  `IOS_DEMO ready https://localhost:${PORT + 1} pid=${process.pid} ${JSON.stringify(ids)}`,
)

let stopping = false
const stop = async () => {
  if (stopping) return
  stopping = true
  https.close()
  await daemon.close({ reapSessions: true })
  await server.close()
  process.exit(0)
}
process.on('SIGTERM', () => void stop())
process.on('SIGINT', () => void stop())
