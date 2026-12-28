/** What my agent rules will do, in the New task box (POD-59), over the real pool.
 *  Serve with `vite.settings-frame-harness.config.ts`; open
 *  /harness/new-task-rules.html?rules&populated and write a prompt. */
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from '@/app/theme'
import { ColdStartComposer } from '@/features/setup/ColdStartComposer'
import { live, pool } from './settings-frame-store'
import '@/index.css'
import '@/styles.css'

const light = new URLSearchParams(location.search).get('theme') === 'light'
localStorage.setItem('podium.theme.mode', light ? 'light' : 'dark')
document.body.style.background = 'var(--background)'

// The box needs a machine with agents it can start; the settings pages' demo rows report none.
const agents = ['claude-code', 'codex', 'grok'].map((kind) => ({
  kind,
  installed: true,
  login: { state: 'in' },
}))
pool.apply({
  type: 'update',
  rows: [
    {
      kind: 'machine',
      id: 'studio',
      value: {
        ...(pool.row('machine', 'studio') as object),
        serviceAssignment: { server: false, agentExecution: true },
        inventory: { os: 'darwin', arch: 'arm64', tools: [], agents },
        installedAgents: agents.map(({ kind }) => kind),
      },
    },
  ],
} as never)

live.condition('studio', {
  online: true,
  since: null,
  availability: { epoch: 'boot', server: false, daemon: true, supervisor: true },
} as never)

createRoot(document.getElementById('root') as HTMLElement).render(
  <ThemeProvider>
    <div className="flex h-screen">
      <ColdStartComposer first={false} />
    </div>
  </ThemeProvider>,
)
