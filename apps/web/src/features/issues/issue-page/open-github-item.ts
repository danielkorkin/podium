import type { ProjectCheckout } from '@podium/client-graph/project-github'
import { githubRepositoryFromOrigin, parseGitHubItemUrl } from '@podium/model/browser'
import { openProjectGitHub } from '@/features/github/open-project-github'

export const isWebLink = (url: string): boolean => /^https?:\/\//i.test(url)

/**
 * Opens a pull request or GitHub issue: in the project's sheet when it belongs to the project's
 * own repository, else its page in the browser.
 */
export function openGitHubItem(checkout: ProjectCheckout | undefined, url: string): void {
  const item = parseGitHubItemUrl(url)
  const own = githubRepositoryFromOrigin(checkout?.origin)
  if (checkout && item && own?.nameWithOwner.toLowerCase() === item.nameWithOwner.toLowerCase()) {
    openProjectGitHub({
      ...checkout,
      tab: item.kind === 'pull' ? 'pulls' : 'issues',
      item: item.number,
    })
  } else if (isWebLink(url)) window.open(url, '_blank', 'noopener,noreferrer')
}
