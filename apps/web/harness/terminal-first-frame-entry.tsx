import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import type { PodiumClientApi } from '@podium/client-core/api'
import { knownReading } from '@podium/client-core/live'
import { asClientPrincipal } from '@podium/client-core/principal'
import { StoreProvider, useClientRuntime } from '@podium/client-core/react'
import type { IssueViewModel } from '@podium/client-core/replica'
import { createMemoryRouterWindow } from '@podium/client-core/router'
import type { ClientRuntime } from '@podium/client-core/runtime-root'
import { machineRecords } from '@podium/client-core/test-support/machine-records'
import { createReplicaFixture } from '@podium/client-core/test-support/replica'
import { asIssueId, asSessionId, asUserId, type SessionMeta } from '@podium/model/browser'
import { preloadTerminalRuntime } from '@podium/terminal-client-react'
import { runInAction } from 'mobx'
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { OperatorFocusProvider } from '@/app/operator-focus'
import { attachWorklistPool } from '@/app/store-worklist-pool'
import { TooltipProvider } from '@/components/ui/tooltip'
import { IssuePage } from '@/features/issues/IssuePage'
import { AgentPanel } from '@/features/terminal/AgentPanel'
import { ConfirmProvider } from '@/lib/hooks/use-confirm'
import { makeIssue } from '@/lib/test-issue'
import '@/index.css'
import '@/styles.css'

// A stored session without live fields. Its panel requests the first reading;
// deliver it after that render, with no terminal attach to repair a wrong birth.
const sessionId = asSessionId('first-frame')
const userId = asUserId('first-frame-viewer')
const issueId = asIssueId('reload-issue')
const params = new URLSearchParams(location.search)
const showIssue = params.get('view') === 'issue'
/** A session start at this stage, e.g. `choosing-agent` (POD-59); `setup`: waiting for its
 *  project's setup (POD-18). */
const stage = params.get('stage')
/** The setup of the folder the session works in, which its agent does not wait for (POD-110):
 *  `needs-approval`, `running` or `command-failed`. */
const setup = params.get('setup')
const showDetail = params.has('detail')
const replica = createReplicaFixture()
const issue = makeIssue({
  id: issueId,
  seq: 6842,
  title: 'Saved review evidence',
  stage: 'review',
  repoId: 'fixture-repo',
  repoPath: '/workspace',
  worktreePath: '/workspace',
  machineId: 'fixture-machine',
  branch: 'issue/session-readings',
  parentBranch: 'integrate/6253-sync-log',
  owner: userId,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  description: 'This attachment was present in the snapshot before the page opened.',
})
replica.applySnapshot('repos', [
  { id: 'fixture-repo', repoPath: '/workspace', prefix: 'POD' } as never,
])
replica.applySnapshot('issueProjections', [issue as never])
replica.applySnapshot('issueDescriptions', [{ id: issueId, text: issue.description }])
replica.applySnapshot('issueBriefs', [{ id: issueId, text: 'Keep the evidence.' }])
replica.applySnapshot('issuePanelArtifacts', [
  {
    id: 'snapshot-artifact',
    issueId,
    position: 0,
    path: 'proof.md',
    title: 'Snapshot attachment',
    addedAt: new Date().toISOString(),
  } as never,
])
replica.applySnapshot('issuePanelTodos', [
  { id: 'snapshot-todo', issueId, position: 0, text: 'Reload evidence', done: true } as never,
])
replica.applySnapshot('issuePanelDeferreds', [
  {
    id: 'snapshot-deferred',
    issueId,
    position: 0,
    text: 'Later work stays visible after reload',
    addedAt: new Date().toISOString(),
  } as never,
])
replica.applySnapshot('issuePanelStates', [
  {
    id: issueId,
    text: 'Review evidence survived the snapshot.',
    updatedAt: new Date().toISOString(),
  } as never,
])
replica.applySnapshot('sessions', [
  {
    sessionId,
    title: showDetail ? 'Search indexing' : 'Live geometry',
    agentKind: showDetail ? 'claude-code' : 'codex',
    cwd: '/workspace',
    status: stage ? 'starting' : 'live',
    ...(stage === 'setup' || setup ? { issueId } : {}),
    ...(params.get('mode') === 'chat' ? { driverFamily: 'server', attachKinds: [] } : {}),
    machineId: 'fixture-machine',
    createdAt: new Date().toISOString(),
    activityAt: new Date().toISOString(),
    origin: { kind: 'spawn' },
    archived: false,
    readAt: null,
    unread: false,
    transcriptAvailable: true,
    resumable: true,
  } as unknown as SessionMeta,
])
if (stage)
  replica.applySnapshot('effects', [
    {
      ...(stage === 'setup'
        ? {
            id: `eff_worktree-setup_session-run:${sessionId}:first-start`,
            kind: 'worktree.setup',
            target: { kind: 'issue', id: issueId },
          }
        : {
            id: 'eff_launch',
            kind: 'session.launch',
            target: { kind: 'session', id: sessionId },
          }),
      input: {},
      cancelRequested: false,
      effect: { status: 'running', attempts: 1, stage },
      createdBy: userId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      revision: 1,
    } as never,
  ])
if (setup)
  replica.applySnapshot('effects', [
    {
      id: 'eff_setup',
      kind: 'worktree.setup',
      target: { kind: 'issue', id: issueId },
      input: {},
      cancelRequested: false,
      effect:
        setup === 'running'
          ? { status: 'running', attempts: 1, stage: 'running' }
          : { status: 'failed', attempts: 1, error: { code: setup, message: '' } },
      result:
        setup === 'needs-approval'
          ? {
              review: {
                hash: 'a'.repeat(64),
                commands: {
                  copy: ['.env'],
                  setup: { posix: ['bun install'], windows: ['bun install'] },
                  setupTimeoutSeconds: 600,
                  teardownTimeoutSeconds: 120,
                },
                scripts: [],
              },
            }
          : setup === 'command-failed'
            ? {
                command: 'bun install',
                exitCode: 1,
                output: 'error: lockfile had changes, but lockfile is frozen',
              }
            : null,
      createdBy: userId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      revision: 1,
    } as never,
  ])
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const machineAnswer = (kind: string) =>
  kind === 'checkpoint.list'
    ? {
        checkpoints: [4, 42, 95].map((minutes, n) => ({
          id: `${1790000000000 - n}-0a1b2c3d`,
          at: minutesAgo(minutes),
          reason: 'turn-end',
          sessionId,
          changed: n + 2,
        })),
        working: false,
        merging: false,
      }
    : {
        files: [
          { path: 'src/cart/total.ts', status: 'M' },
          { path: 'src/cart/discount.ts', status: 'D' },
        ],
        total: 2,
      }
const records = machineRecords(userId, {
  id: 'fixture-machine',
  name: 'Fixture host',
  online: true,
  loggedOutHarnesses: [],
})
replica.applySnapshot(
  'machines',
  records.filter((row) => row.entity === 'machine').map((row) => row.value) as never,
)
replica.applySnapshot(
  'machineAccess',
  records.filter((row) => row.entity === 'machineAccess').map((row) => row.value) as never,
)

const api = {
  machineQueries: {
    ask: {
      query: async ({ kind }: { kind: string }) => ({ ok: true, answer: machineAnswer(kind) }),
    },
  },
  settings: { get: { query: async () => ({}) } },
  quota: { summary: { query: async () => [] } },
  sessions: { transcriptRead: { query: async () => ({ items: [], hasMore: false }) } },
  sync: { load: { query: async () => ({ records: [], gone: [] }) } },
  issues: {
    get: { query: async () => null },
    collaborators: { query: async () => [] },
    comments: { query: async () => [] },
    events: { query: async () => [] },
    mailInbox: { mutate: async () => [] },
  },
} as unknown as PodiumClientApi
function attach(runtime: ClientRuntime) {
  runtime.ui.setPanelMode(sessionId, params.get('mode') === 'chat' ? 'chat' : 'native')
  runInAction(() => {
    runtime.live.applyTopic(
      'machine.condition',
      'fixture-machine',
      knownReading({ online: true, since: null }, Date.now()),
    )
  })
  return attachWorklistPool(runtime, (error) => {
    throw error
  })
}

function TerminalWithLateReading() {
  const runtime = useClientRuntime()
  useEffect(() => {
    const renderedAt = performance.now()
    const timer = setTimeout(() => {
      const label = document.getElementById('first-frame-reading')
      if (label) {
        label.dataset.deliveryDelayMs = String(performance.now() - renderedAt)
        label.dataset.mountedBeforeReading = String(
          Boolean((window as unknown as { __podium?: unknown }).__podium),
        )
      }
      runInAction(() => {
        if (showDetail)
          runtime.live.applyTopic(
            'session.agentDetail',
            sessionId,
            knownReading({ line: 'Bash bun run build', tasks: [] }, Date.now()),
          )
        runtime.live.applyTopic(
          'session.terminalState',
          sessionId,
          knownReading({ controller: null, geometry: { cols: 132, rows: 43 } }, Date.now()),
        )
      })
    }, 100)
    return () => clearTimeout(timer)
  }, [runtime])
  return <AgentPanel sessionId={sessionId} />
}

// The warm renderer is the losing case: module download cannot hide the round trip.
await preloadTerminalRuntime()
const root = document.getElementById('root')
if (!root) throw new Error('Missing harness root')
createRoot(root).render(
  <StoreProvider
    principal={asClientPrincipal(userId)}
    config={{ httpOrigin: 'http://offline.invalid', wsClientUrl: 'ws://offline.invalid' }}
    api={api}
    createReplicaFn={() => replica}
    routerWindow={createMemoryRouterWindow()}
    networkEnabled={false}
    attachRuntime={attach}
    onFatalError={(error) => {
      throw error
    }}
  >
    <ConfirmProvider>
      <TooltipProvider>
        <OperatorFocusProvider missionId={null}>
          <main
            style={{
              padding: 24,
              height: '100vh',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <header>
              <h1 style={{ fontSize: 20 }}>
                {showIssue ? 'Reloaded issue page' : 'Terminal first frame'}
              </h1>
              <p id="first-frame-reading">
                {showIssue
                  ? 'Evidence loaded from the initial snapshot.'
                  : 'Waiting for the terminal constructor…'}
              </p>
              <p style={{ color: 'var(--text-dim)' }}>
                {showIssue
                  ? 'No incremental record update is sent. Reload must retain the attachment and deferred item.'
                  : 'Size reading arrives 100 ms after the panel renders: 132 × 43. Attach is disabled.'}
              </p>
            </header>
            <section style={{ flex: 1, minHeight: 0, border: '1px solid var(--border)' }}>
              {showIssue ? (
                <IssuePage
                  issue={issue as IssueViewModel}
                  orderedIds={[issueId]}
                  onBack={() => {}}
                  onNavigate={() => {}}
                />
              ) : (
                <TerminalWithLateReading />
              )}
            </section>
          </main>
        </OperatorFocusProvider>
      </TooltipProvider>
    </ConfirmProvider>
  </StoreProvider>,
)
