import type { ProjectGitHubView } from '@podium/client-graph/project-github-view'
import type { IssueId } from '@podium/model/browser'
import { createContext, useContext } from 'react'
import type { ProjectGitHubTarget } from './open-project-github'

/** What the sheet's parts share: this opening's view, and the ways out of the sheet. */
export interface ProjectGitHubAccess {
  readonly view: ProjectGitHubView
  readonly target: ProjectGitHubTarget
  readonly openTask: (id: IssueId) => void
  readonly close: () => void
}
export const ProjectGitHubContext = createContext<ProjectGitHubAccess | null>(null)
export function useProjectGitHub(): ProjectGitHubAccess {
  const access = useContext(ProjectGitHubContext)
  if (!access) throw new Error('This part belongs inside the project GitHub sheet.')
  return access
}
