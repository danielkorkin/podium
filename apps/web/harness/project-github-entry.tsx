import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { openProjectGitHub, type ProjectGitHubTab } from '@/features/github/open-project-github'
import { ProjectGitHubHost } from '@/features/github/ProjectGitHubHost'
import '@/index.css'
import '@/styles.css'

/** ?tab=pulls|issues|branches &item=128 &gate=missing|logged-out|no-repository|failed|offline|waiting
 *  &origin=none &theme=light */
const query = new URLSearchParams(location.search)
document.documentElement.setAttribute('data-theme', 'podium')
document.documentElement.classList.toggle('dark', query.get('theme') !== 'light')
document.body.style.background = 'var(--background)'
const item = Number(query.get('item'))
function Opener(): null {
  useEffect(() => {
    openProjectGitHub({
      machineId: 'studio',
      path: '/work/weather-station',
      name: 'weather-station',
      origin:
        query.get('origin') === 'none'
          ? 'https://git.example.com/acme/weather-station.git'
          : 'git@github.com:acme/weather-station.git',
      tab: (query.get('tab') as ProjectGitHubTab | null) ?? 'pulls',
      ...(item ? { item } : {}),
    })
  }, [])
  return null
}
// The opener stands after the host, so its effect finds the host listening.
createRoot(document.getElementById('root') as HTMLElement).render(
  <>
    <ProjectGitHubHost />
    <Opener />
  </>,
)
