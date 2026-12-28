/** Agent rules on a task (POD-12): the planned agent before a start, the chosen rule after it.
 *  Serve with `vite.settings-frame-harness.config.ts`; open /harness/agent-rules.html?rules. */
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from '@/app/theme'
import { IssueAgentSettings } from '@/features/issues/IssueAgentSettings'
import { IssueSessionRow } from '@/features/issues/IssueCompactControls'
import { pool } from './settings-frame-store'
import '@/index.css'
import '@/styles.css'

const light = new URLSearchParams(location.search).get('theme') === 'light'
localStorage.setItem('podium.theme.mode', light ? 'light' : 'dark')
document.body.style.background = 'var(--background)'

const task = (id: string, title: string, over: object = {}) => ({
  id,
  seq: 1,
  title,
  type: 'task',
  stage: 'backlog',
  labels: [],
  deps: [],
  repoPath: '/src/demo',
  defaultAgent: 'auto',
  defaultModel: 'auto',
  defaultEffort: 'auto',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...over,
})
const tasks = [
  task('t1', 'Correct the setup guide', { labels: ['docs'] }),
  task('t2', 'Reword the empty inbox'),
  task('t3', 'Speed up the feed', { defaultAgent: 'codex' }),
]
const session = (sessionId: string, name: string, agentRoute?: object) => ({
  sessionId,
  name,
  title: name,
  agentKind: 'claude-code',
  cwd: '/src/demo',
  status: 'live',
  archived: false,
  createdAt: '2026-01-01T00:00:00Z',
  lastActiveAt: '2026-01-01T00:00:00Z',
  ...(agentRoute ? { agentRoute } : {}),
})
const sessions = [
  session('s1', 'Setup guide', { by: 'rule', rule: 'label docs or copy', profile: 'Quick edits' }),
  session('s2', 'Empty inbox', {
    by: 'model',
    rule: 'Small wording changes in the interface',
    profile: 'Quick edits',
  }),
  session('s3', 'Feed speed', { by: 'default', reason: 'slow' }),
  session('s4', 'Agent picked by hand'),
]
pool.apply({
  type: 'update',
  rows: tasks.map((value) => ({ kind: 'issue', id: value.id, value })),
} as never)

createRoot(document.getElementById('root') as HTMLElement).render(
  <ThemeProvider>
    <div data-testid="agent-rules" className="flex w-[380px] flex-col gap-5 p-4">
      {tasks.map((value) => (
        <div key={value.id} className="flex flex-col gap-2">
          <p className="text-[12.5px] text-foreground">{value.title}</p>
          <IssueAgentSettings issue={value as never} machines={[]} />
        </div>
      ))}
      <div>
        {sessions.map((value) => (
          <IssueSessionRow key={value.sessionId} session={value as never} onOpen={() => {}} />
        ))}
      </div>
    </div>
  </ThemeProvider>,
)
