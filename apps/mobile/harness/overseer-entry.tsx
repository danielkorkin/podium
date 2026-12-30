// The Overseer's screen on the phone (POD-166) in every state, and its row. The real view model and
// models over rows of invented content.
// ?theme=light|dark&scene=row|present|leaving|away|blocked|settled|starting|back|back-log

import { fullDevice } from '@podium/client-graph/full-device-fixture'
import { OverseerScreen } from '@podium/client-graph/overseer-screen'
import { MobxPool } from '@podium/client-graph/pool'
import { asUserId, resolveUserPreferences } from '@podium/model'
import { OVERSEER_ANSWER_IN_SESSION, overseerRowId } from '@podium/model/browser'
import { createRoot } from 'react-dom/client'
import { StyleSheet, Text, View } from 'react-native'
import { OverseerRowView } from '../src/components/OverseerRow'
import { OverseerPage } from '../src/screens/OverseerScreen'
import { color, sans } from '../src/theme/theme'
import { showPool } from './overseer-stubs'

const params = new URLSearchParams(location.search)
const scene = params.get('scene') ?? 'away'
const ME = 'demo'
const away = ['away', 'blocked', 'settled', 'starting', 'terminal'].includes(scene)
const start = new Date()
start.setDate(start.getDate() - 1)
start.setHours(22, 40, 0, 0)
/** `minutes` after the person left. */
const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000).toISOString()

const pool = fullDevice(new MobxPool({ selectedIssueId: null, coarseNow: 0 }))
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
  return entryId
}

put('repo', 'repo-kelvra', { id: 'repo-kelvra', path: '/home/person/kelvra', prefix: 'KEL' })
for (const [seq, title] of [
  [2, 'Comparison page'],
  [23, 'Pricing page refresh'],
  [19, 'Launch week changelog'],
  [21, 'Fix trial expiry banner'],
  [25, 'Docs search relevance'],
] as const)
  put('issue', `i${seq}`, {
    id: `i${seq}`,
    seq,
    prefix: 'KEL',
    repoId: 'repo-kelvra',
    title,
    stage: 'in_progress',
    repoPath: '/home/person/kelvra',
    createdAt: at(-600),
    updatedAt: at(0),
  })

run('last', {
  startedAt: at(-2 * 1440),
  endedAt: at(-2 * 1440 + 540),
  sessionId: 'overseer-last',
  handover: 'KEL-2 has its first draft. Nothing waits for you.',
})
if (scene !== 'starting' && scene !== 'present' && scene !== 'leaving')
  run('now', {
    startedAt: at(0),
    sessionId: 'overseer',
    ...(away
      ? {}
      : {
          endedAt: at(9 * 60 + 20),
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
if (scene !== 'starting' && scene !== 'present' && scene !== 'leaving') {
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
}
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
  for (const [seq, name] of [
    [23, 'Pricing page refresh'],
    [21, 'Fix trial expiry banner'],
  ] as const)
    put('session', `s${seq}`, {
      sessionId: `s${seq}`,
      name,
      agentKind: 'claude-code',
      status: 'live',
      archived: false,
      cwd: '/home/person/kelvra',
      createdAt: at(-600),
    })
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
let settled: string | null = null
if (scene === 'terminal')
  entry(490, 'held', 'Tool permission: Bash: bun run build', {
    state: 'open',
    issueId: 'i21',
    sessionId: 's21',
    why: 'Podium has no way to answer it.',
    needs: OVERSEER_ANSWER_IN_SESSION,
  })
if (scene === 'settled')
  settled = entry(300, 'blocked', 'Which region should the new bucket use?', {
    state: 'answered',
    answer: 'The one closest to our users',
  })
if (['blocked', 'settled', 'back', 'back-log'].includes(scene)) {
  entry(330, 'held', 'Launch week changelog is ready to merge', {
    state: 'open',
    issueId: 'i19',
    why: 'Merging publishes it, and you hold merges.',
    options: ['Merge it', 'Keep it open'],
  })
  if (scene !== 'settled')
    entry(481, 'blocked', 'Should expired trials keep read access?', {
      state: 'open',
      issueId: 'i21',
      why: 'The agent asked this without options. Your instructions keep billing rules with you, so I did not answer.',
      needs: 'KEL-21 is stopped until you answer. Other work goes on.',
      options: ['Keep read access for 7 days', 'Lock right away'],
    })
}
const preferences = resolveUserPreferences(undefined, asUserId(ME))
put('userPreferences', ME, {
  ...preferences,
  id: ME,
  away: {
    ...preferences.away,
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
showPool(pool)

const screen = new OverseerScreen(
  {
    pool,
    transport: {
      sync: {
        submit: {
          mutate: async () => {
            if (params.has('refused')) throw new Error('This item was already answered.')
            return {
              outcome: 'applied',
              result: { outcome: 'heard' },
              receipt: { feedId: 'harness', epoch: 'harness', seq: 1 },
              replayed: false,
            }
          },
        },
      },
    } as never,
    setPreferences: async () => {},
  },
  ME,
)
if (scene === 'leaving') screen.startLeaving()
if (scene === 'terminal') screen.focus(`e${String(count).padStart(2, '0')}`)
if (scene === 'back-log') screen.setShowLog(true)
if (settled) screen.focus(settled)

const nothing = () => {}
function Scene() {
  if (scene === 'row')
    return (
      <View style={styles.work}>
        <Text style={styles.title}>Work</Text>
        <OverseerRowView status={null} onOpen={nothing} />
        <OverseerRowView status="Away" onOpen={nothing} />
        <OverseerRowView status="Away until 18:00" onOpen={nothing} />
        <OverseerRowView status="Away" needsYou onOpen={nothing} />
      </View>
    )
  return (
    <OverseerPage
      screen={screen}
      actions={{ openSession: nothing, openIssue: nothing }}
      onBack={nothing}
    />
  )
}

const styles = StyleSheet.create({
  work: { flex: 1, paddingTop: 60, backgroundColor: color.bg },
  title: { ...sans(600), color: color.text, fontSize: 28, padding: 16 },
})
const root = document.getElementById('root')
if (!root) throw new Error('Missing harness root')
createRoot(root).render(<Scene />)
