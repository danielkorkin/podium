/**
 * SETTINGS → Projects, REAL, IN A BROWSER (POD-6267).
 *
 * Mounts the SHIPPING `ReposSection` in the real settings frame, which owns the
 * page of one project. `?theme=light` opens the Paper appearance; a narrow
 * window checks the stacked layout.
 */
import {
  legacyServerCapabilities,
  ServerCapabilitiesContext,
} from '@podium/client-core/react/server-capabilities'
import type { JSX } from 'react'
import { createRoot } from 'react-dom/client'
import { ProjectCommandsSection } from '@/features/settings/sections/project-commands'
import { ReposSection } from '@/features/settings/sections/repos'
import { SettingsControlsContext } from '@/features/settings/sections/shared'
import { SettingsFrame } from '@/features/settings/settings-frame'
import { sceneName } from './repos-settings-store'
import '@/index.css'
import '@/styles.css'

const params = new URLSearchParams(location.search)

function Shell(): JSX.Element {
  return (
    <ServerCapabilitiesContext.Provider value={legacyServerCapabilities}>
      <SettingsControlsContext.Provider
        value={{ permitted: { 'records.instancePreferences.edit': true } }}
      >
        <div data-testid="repos-harness" data-scene={sceneName()}>
          <SettingsFrame
            page="projects"
            selectedPage
            viewer={{ status: 'ready', sections: [], retry() {} }}
            onClose={() => {}}
            onPageChange={() => {}}
          >
            {params.get('scene') === 'commands' ? (
              <ProjectCommandsSection repoId="repo-podium" name="podium" />
            ) : (
              <ReposSection podiumDefault="main" />
            )}
          </SettingsFrame>
        </div>
      </SettingsControlsContext.Provider>
    </ServerCapabilitiesContext.Provider>
  )
}

document.documentElement.setAttribute('data-theme', 'podium')
document.documentElement.classList.toggle('dark', params.get('theme') !== 'light')
createRoot(document.getElementById('root') as HTMLElement).render(<Shell />)
