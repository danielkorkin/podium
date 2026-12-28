export type ProjectGitHubTab = 'pulls' | 'issues' | 'branches'

/** The project whose pull requests, issues and branches to show. */
export interface ProjectGitHubTarget {
  readonly machineId: string | undefined
  readonly path: string
  readonly name: string
  readonly origin: string | null
  readonly tab?: ProjectGitHubTab
  /** A pull request or issue number to open at once; needs `tab`. */
  readonly item?: number
}

export const OPEN_PROJECT_GITHUB_EVENT = 'podium:open-project-github'

/** Asks the shell for the project's GitHub sheet. {@link ProjectGitHubHost} answers. */
export function openProjectGitHub(target: ProjectGitHubTarget): void {
  window.dispatchEvent(new CustomEvent(OPEN_PROJECT_GITHUB_EVENT, { detail: target }))
}
