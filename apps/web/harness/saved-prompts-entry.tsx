/** Settings → Saved prompts in the real settings frame, over `saved-prompts-store.ts`.
 *  `?theme=light`, `?empty`. Serve it with `vite.saved-prompts-harness.config.ts`. */
import { createRoot } from 'react-dom/client'
import { SavedPromptsSection } from '@/features/saved-prompts/SavedPromptsSection'
import { SettingsFrame } from '@/features/settings/settings-frame'
import '@/index.css'
import '@/styles.css'

const params = new URLSearchParams(location.search)
document.documentElement.setAttribute('data-theme', 'podium')
document.documentElement.classList.toggle('dark', params.get('theme') !== 'light')
createRoot(document.getElementById('root') as HTMLElement).render(
  <SettingsFrame
    page="prompts"
    selectedPage
    onPageChange={() => {}}
    onClose={() => {}}
    viewer={{ sections: [] } as never}
    controls={{ permitted: {} } as never}
  >
    <SavedPromptsSection />
  </SettingsFrame>,
)
