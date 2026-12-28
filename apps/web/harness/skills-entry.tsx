/**
 * SETTINGS → Skills, REAL, IN A BROWSER: the shipping `SkillsSection` in the settings pane's own
 * classes, over a real pool and a stubbed `skills.list` answer (`skills-store.ts`).
 * `?theme=light` opens the Paper appearance, `?width=` narrows the pane, and
 * `?scene=error|empty` shows those states. Serve it with `vite.skills-harness.config.ts`.
 */
import { createRoot } from 'react-dom/client'
import { SettingsControlsContext } from '@/features/settings/sections/shared'
import { SkillsSection } from '@/features/skills/SkillsSection'
import { ConfirmProvider } from '@/lib/hooks/use-confirm'
import { patch, settings } from './skills-store'
import '@/index.css'
import '@/styles.css'

const params = new URLSearchParams(location.search)
document.documentElement.setAttribute('data-theme', 'podium')
document.documentElement.classList.toggle('dark', params.get('theme') !== 'light')
createRoot(document.getElementById('root') as HTMLElement).render(
  <SettingsControlsContext.Provider value={{ permitted: { 'records.userPreferences.edit': true } }}>
    <div
      className="app-sheet-settings settings-pane"
      style={{
        width: Number(params.get('width') ?? 940),
        background: 'var(--card)',
        color: 'var(--text)',
        minHeight: '100vh',
      }}
      data-testid="skills-harness"
    >
      <div className="settings-pane-scroll" style={{ overflow: 'visible' }}>
        <div className="settings-measure settings-section-enter">
          <ConfirmProvider>
            <SkillsSection settings={settings} patch={patch} />
          </ConfirmProvider>
        </div>
      </div>
    </div>
  </SettingsControlsContext.Provider>,
)
