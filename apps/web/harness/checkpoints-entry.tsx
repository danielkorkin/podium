import { asMachineId } from '@podium/model/browser'
import { createRoot } from 'react-dom/client'
import { GitPanelView } from '@/features/git/GitPanelView'
import '@/index.css'
import '@/styles.css'

const light = new URLSearchParams(location.search).get('theme') === 'light'
document.documentElement.setAttribute('data-theme', 'podium')
document.documentElement.classList.toggle('dark', !light)
createRoot(document.getElementById('root') as HTMLElement).render(
  <div style={{ width: 360, height: 760, display: 'flex', background: 'var(--card)' }}>
    <GitPanelView cwd="/workspace/project" machineId={asMachineId('laptop')} />
  </div>,
)
