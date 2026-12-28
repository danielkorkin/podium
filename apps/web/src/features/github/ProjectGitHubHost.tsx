import type { JSX } from 'react'
import { Suspense, useCallback, useEffect, useState } from 'react'
import { throughRestarts } from '@/lib/chunk-recovery'
import { lazy } from '@/lib/lazy-surface'
import { OPEN_PROJECT_GITHUB_EVENT, type ProjectGitHubTarget } from './open-project-github'

const ProjectGitHubSheet = lazy(() =>
  throughRestarts(() => import('./ProjectGitHubSheet')).then((module) => ({
    default: module.ProjectGitHubSheet,
  })),
)

/** Mounted once by the shell. Renders nothing until a project's sheet is asked for. */
export function ProjectGitHubHost(): JSX.Element | null {
  const [opened, setOpened] = useState<{ target: ProjectGitHubTarget; id: number } | null>(null)
  useEffect(() => {
    const onOpen = (event: Event): void => {
      const target = (event as CustomEvent<ProjectGitHubTarget>).detail
      setOpened((previous) => ({ target, id: (previous?.id ?? 0) + 1 }))
    }
    window.addEventListener(OPEN_PROJECT_GITHUB_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_PROJECT_GITHUB_EVENT, onOpen)
  }, [])
  const close = useCallback(() => setOpened(null), [])
  if (!opened) return null
  return (
    <Suspense fallback={null}>
      {/* Each opening is a new view, so nothing of the last project is left in it. */}
      <ProjectGitHubSheet key={opened.id} target={opened.target} onClose={close} />
    </Suspense>
  )
}
