import { lazy } from '@podium/mobx-helpers'
import { parseGitHubItemUrl } from '@podium/model/browser'
import type { GitHubPullSummaryWire, GitHubReadStateWire } from '@podium/protocol'
import { action } from 'mobx'
import { AnswerRefresh, type AnswerSignal } from './answer-refresh'
import { RequestAnswer } from './request-answer'

export interface IssuePullAnswer {
  readonly github: GitHubReadStateWire
  readonly pull: GitHubPullSummaryWire | null
}

export interface IssuePullPorts {
  /** Focus and visibility when absent: GitHub gives no signal. */
  refreshSignal?: AnswerSignal
  read(number: number): Promise<IssuePullAnswer>
}

export type IssuePullState = GitHubPullSummaryWire['state']

/**
 * The open task's pull request, asked for when its page opens. `pull` is undefined until GitHub
 * answered, and stays so when it cannot be read: the page then shows the plain link. A refresh
 * that fails keeps the last reading.
 */
export class IssuePullView {
  readonly request = new RequestAnswer<GitHubPullSummaryWire>()
  private readonly refreshes: AnswerRefresh

  constructor(
    readonly url: string,
    private readonly ports: IssuePullPorts,
  ) {
    this.refreshes = new AnswerRefresh(() => this.refresh(), ports.refreshSignal)
  }

  open(): void {
    if (parseGitHubItemUrl(this.url)?.kind === 'pull') this.refreshes.open()
  }

  @lazy get pull(): GitHubPullSummaryWire | undefined {
    return this.request.answer
  }
  @lazy get state(): IssuePullState | undefined {
    return this.pull?.state
  }
  /** Work is still to come on it, so its checks and review matter. */
  @lazy private get unfinished(): boolean {
    return this.state === 'open' || this.state === 'draft'
  }
  @lazy get checksText(): string | undefined {
    const checks = this.unfinished ? this.pull?.checks : undefined
    switch (checks?.state) {
      case 'passing':
        return 'Checks passing'
      case 'pending':
        return 'Checks running'
      case 'failing':
        return checks.failed === 1 ? '1 check failing' : `${checks.failed} checks failing`
      default:
        return undefined
    }
  }
  @lazy get checksFailing(): boolean {
    return this.unfinished && this.pull?.checks.state === 'failing'
  }
  @lazy get reviewText(): string | undefined {
    switch (this.unfinished ? this.pull?.review : undefined) {
      case 'approved':
        return 'Approved'
      case 'changes-requested':
        return 'Changes requested'
      case 'required':
        return 'Review needed'
      default:
        return undefined
    }
  }

  private async refresh(): Promise<void> {
    const asked = parseGitHubItemUrl(this.url)
    if (!asked) return
    await this.request.load(async () => {
      const { github, pull } = await this.ports.read(asked.number)
      if (github.state !== 'ready' || !pull) throw new Error('The pull request could not be read.')
      // A checkout with several remotes may answer for another repository's pull request.
      const answered = parseGitHubItemUrl(pull.url)
      if (
        answered?.number !== asked.number ||
        answered.nameWithOwner.toLowerCase() !== asked.nameWithOwner.toLowerCase()
      )
        throw new Error('This is another pull request.')
      return pull
    })
  }

  @action close(): void {
    this.refreshes.close()
    this.request.close()
  }
}
