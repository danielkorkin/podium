// The Overseer's page (POD-165) in every state, its sidebar row, and the approval popup for a
// command monitor. The real view model and models over rows of invented content.
// /harness/overseer.html?theme=light|dark&scene=present|leaving|away|blocked|terminal|starting|back|row|approval
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import { referenceView } from '@podium/client-graph/issue-reference'
import { OverseerScreen } from '@podium/client-graph/overseer-screen'
import { OVERSEER_ANSWER_IN_SESSION, subscriptionRowId } from '@podium/model'
import { overseerRowId } from '@podium/model/browser'
import { reaction } from 'mobx'
import type { JSX } from 'react'
import { createRoot } from 'react-dom/client'
import { ApprovalDialog } from '@/app/ApprovalDialog'
import { TriggersSection } from '@/features/automations/TriggersSection'
import { NoticeTray } from '@/features/notices/NoticeTray'
import { OverseerRowView } from '@/features/overseer/OverseerRow'
import { OverseerPage } from '@/features/overseer/OverseerView'
import { bindIssueRefAnchors } from '@/lib/issue-chip-liveness'
import { setKnownRefPrefixes } from '@/lib/markdown-references'
import { pool } from './settings-frame-store'
import '@/index.css'
import '@/styles.css'

const params = new URLSearchParams(location.search)
const scene = params.get('scene') ?? 'away'
document.documentElement.dataset.theme = 'podium'
document.documentElement.classList.toggle('dark', params.get('theme') === 'dark')

const ME = 'demo'
setKnownRefPrefixes(['KEL'])
const away = ['away', 'bell', 'blocked', 'terminal', 'starting'].includes(scene)
const start = new Date()
start.setDate(start.getDate() - 1)
start.setHours(22, 40, 0, 0)
/** `minutes` after the person left. */
const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000).toISOString()

const rows: { kind: string; id: string; value: unknown }[] = []
const put = (kind: string, id: string, value: object) => rows.push({ kind, id, value })
const run = (runId: string, value: object) =>
  put('overseerRun', overseerRowId(ME, runId), { runId, ownerUserId: ME, starts: 1, ...value })
let count = 0
const entry = (minutes: number, kind: string, body: string, value: object = {}) => {
  const entryId = `e${String(++count).padStart(2, '0')}`
  put('overseerEntry', overseerRowId(ME, entryId), {
    entryId,
    runId: 'now',
    ownerUserId: ME,
    kind,
    body,
    createdAt: at(minutes),
    ...value,
  })
}

put('repo', 'repo-kelvra', { id: 'repo-kelvra', path: '/home/person/kelvra', prefix: 'KEL' })
const AGENTS = [
  [2, 'Comparison page', 'idle', 'claude-code'],
  [23, 'Pricing page refresh', 'working', 'claude-code'],
  [19, 'Launch week changelog', 'idle', 'codex'],
  [21, 'Fix trial expiry banner', 'working', 'codex'],
  [25, 'Docs search relevance', 'working', 'claude-code'],
] as const
for (const [seq, title, phase, agentKind] of AGENTS) {
  put('issue', `i${seq}`, {
    id: `i${seq}`,
    seq,
    prefix: 'KEL',
    repoId: 'repo-kelvra',
    title,
    stage: 'in_progress',
    repoPath: '/home/person/kelvra',
    joinedAt: at(-600),
    createdAt: at(-600),
    updatedAt: at(0),
  })
  put('session', `s${seq}`, {
    sessionId: `s${seq}`,
    issueId: `i${seq}`,
    title,
    agentKind,
    status: 'live',
    archived: false,
    cwd: '/home/person/kelvra',
    machineId: 'studio',
    createdAt: at(-600),
    agentState: { phase, since: at(0), openTaskCount: 0 },
  })
}

run('last', {
  startedAt: at(-2 * 1440),
  endedAt: at(-2 * 1440 + 540),
  sessionId: 'overseer-last',
  handover: 'KEL-2 has its first draft. Nothing waits for you.',
})
if (scene !== 'starting' && scene !== 'present')
  run('now', {
    startedAt: at(0),
    sessionId: 'overseer',
    ...(away
      ? {}
      : {
          endedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
          handover: [
            'KEL-23 is finished and in review. KEL-25 has one part left and goes on.',
            '',
            '**Look first at**',
            '',
            '- KEL-21 waits for your answer about trials.',
            '- KEL-19 is ready to merge. I held it, because merging publishes it.',
          ].join('\n'),
          handoverSource: 'overseer',
        }),
  })
entry(2, 'accepted', 'KEL-23: took the recommended layout, two columns.')
entry(34, 'moved', 'Plan limit near on Codex. Paused KEL-25 until it resets at 00:10.')
entry(70, 'asked', 'KEL-23 matters most tonight.')
entry(71, 'said', 'Understood. KEL-23 goes first, and KEL-25 waits until the plan resets.')
entry(92, 'moved', 'Tests on main turned red after KEL-25. Sent the failing test to its agent.')
entry(148, 'decided', 'Let KEL-23 run the image optimiser, once.', {
  why: 'It writes only inside its own worktree, and the pull request shows every changed file.',
})
entry(203, 'moved', 'Plan reset. Started KEL-25 again.')
entry(
  420,
  'noted',
  'The comparison page and the changelog are finished. Pricing is on its last section.',
)
if (scene !== 'away') {
  entry(330, 'held', 'Launch week changelog is ready to merge', {
    state: 'open',
    issueId: 'i19',
    why: 'Merging publishes it, and you hold merges.',
    options: ['Merge it', 'Keep it open'],
  })
  entry(481, 'blocked', 'Should expired trials keep read access?', {
    state: 'open',
    issueId: 'i21',
    why: 'The agent asked this without options. Your instructions keep billing rules with you, so I did not answer.',
    needs: 'KEL-21 is stopped until you answer. Other work goes on.',
    options: ['Keep read access for 7 days', 'Lock right away'],
  })
}
if (scene === 'terminal')
  entry(490, 'held', 'Tool permission: Bash: bun run build', {
    state: 'open',
    issueId: 'i21',
    sessionId: 's21',
    why: 'Podium has no way to answer it.',
    needs: OVERSEER_ANSWER_IN_SESSION,
  })
const monitor = (id: string, event: string, value: object = {}) =>
  put('subscription', subscriptionRowId('session', 'overseer', id), {
    id: subscriptionRowId('session', 'overseer', id),
    subscriptionId: id,
    subscriberKind: 'session',
    subscriberId: 'overseer',
    event,
    sourceKind: 'mine',
    sourceRef: '',
    deliverNudge: true,
    deliverNotify: false,
    origin: 'custom',
    enabled: true,
    createdAt: at(0),
    ...value,
  })
monitor('m1', 'prompt.opened')
monitor('m2', 'issue.stage_changed', { filter: { stage: 'review' } })
monitor('m3', 'timer.every', { filter: { every: '30m' } })
monitor('m4', 'command.failed', {
  filter: { run: 'curl -fsS https://staging.example.com/health', every: '5m' },
  enabled: false,
})

const ask = (id: string, seq: number, kind: string) =>
  put('pendingInteraction', id, {
    id,
    sessionId: `s${seq}`,
    kind,
    payload: { reason: 'trust-prompt' },
    answerable: 'keystroke-emulated',
    status: 'asked',
    askedAt: at(-seq),
  })
if (scene === 'leaving' && !params.has('none')) {
  ask('ask-1', 23, 'permission')
  ask('ask-2', 21, 'recovery')
  for (const [seq, id] of [
    [23, 'ask-1'],
    [21, 'ask-2'],
  ] as const)
    put('noticeSession', `s${seq}`, { messages: [], interactions: [id] })
  put('noticeCatalog', 'catalog', {
    messages: [],
    interactions: ['ask-1', 'ask-2'],
    deadLetters: [],
  })
}

const saved = pool.row('userPreferences', ME) as unknown as { away: object }
put('userPreferences', ME, {
  ...saved,
  away: {
    ...saved.away,
    enabled: away,
    instructions: 'Never merge to main. Billing rules are mine to decide.',
    note: away ? '' : 'Start with the login page.',
    thisTime: {
      policy: {},
      instructions: '',
      until: away && scene !== 'blocked' ? at(9 * 60 + 20) : '',
    },
  },
})
pool.apply({ type: 'update', rows } as never)

const screen = new OverseerScreen(
  {
    pool,
    transport: {
      sync: {
        submit: {
          mutate: async () => ({
            outcome: 'applied',
            result: { outcome: 'heard' },
            receipt: { feedId: 'harness', epoch: 'harness', seq: 1 },
            replayed: false,
          }),
        },
      },
    } as never,
    setPreferences: async () => {},
  },
  ME,
)
if (scene === 'leaving') screen.startLeaving()
if (scene === 'terminal') screen.focus(`e${count}`)
if (params.has('log')) screen.setShowLog(true)
const nothing = () => {}
// The app's shell keeps every task chip live (RefMiniviewHost); the page is drawn without it here.
bindIssueRefAnchors(document.body, {
  watch: (ref, paint) =>
    reaction(
      () => referenceView(pool as never).read(ref),
      (model) => paint(typeof model === 'symbol' ? 'loading' : (model ?? null)),
      { fireImmediately: true },
    ),
})

function Scene(): JSX.Element {
  if (scene === 'approval')
    return (
      <main style={{ height: 420 }}>
        <ApprovalDialog />
      </main>
    )
  if (scene === 'bell')
    return (
      <main className="flex justify-end p-2" style={{ height: 420 }}>
        <NoticeTray />
      </main>
    )
  if (scene === 'triggers')
    return (
      <main className="p-4">
        <TriggersSection trpc={{} as never} />
      </main>
    )
  if (scene === 'row')
    return (
      <main className="bg-sidebar pb-3" style={{ width: 300 }}>
        <OverseerRowView current={false} status={null} onOpen={nothing} />
        <OverseerRowView current={false} status="Away" onOpen={nothing} />
        <OverseerRowView current status="Away until 18:00" onOpen={nothing} />
      </main>
    )
  return (
    <main className="flex bg-background" style={{ height: '100vh' }}>
      <OverseerPage
        screen={screen}
        actions={{
          openSession: nothing,
          openIssue: nothing,
          openFile: nothing,
          openSettings: nothing,
        }}
      />
    </main>
  )
}
document.body.style.background = 'var(--background)'
createRoot(document.getElementById('root') as HTMLElement).render(<Scene />)
