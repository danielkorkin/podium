import { lazy } from '@podium/mobx-helpers'
import {
  type FailedCheck,
  failedChecksMessage,
  gitHubActionsJob,
  parseGitHubItemUrl,
  reviewCommentMessage,
} from '@podium/model/browser'
import type {
  GitHubCheckWire,
  GitHubCommentWire,
  GitHubPullDetailWire,
  GitHubReadStateWire,
  GitHubThreadWire,
} from '@podium/protocol'
import { action, observable, runInAction } from 'mobx'
import { AnswerRefresh, type AnswerSignal } from './answer-refresh'
import { RequestAnswer } from './request-answer'

export interface IssuePullAnswer {
  readonly github: GitHubReadStateWire
  readonly pull: GitHubPullDetailWire | null
}
export interface IssuePullThreads {
  readonly threads: readonly GitHubThreadWire[]
  readonly more: boolean
}

export interface IssuePullPorts {
  /** Focus and visibility when absent: GitHub gives no signal. */
  refreshSignal?: AnswerSignal
  read(number: number): Promise<IssuePullAnswer>
  readThreads(number: number): Promise<IssuePullThreads & { readonly github: GitHubReadStateWire }>
  readLog(job: number): Promise<{ readonly github: GitHubReadStateWire; readonly log: string }>
  /** Hands `body` to the task's agent. `key` is the same when one item is tried again. */
  send(body: string, key: string): Promise<void>
}

export type IssuePullState = GitHubPullDetailWire['state']

/** Logs one message quotes; the others are named with their address. */
const LOGS_SENT = 3

/**
 * The open task's pull request, asked for when its page opens. `pull` is undefined until GitHub
 * answered, and stays so when it cannot be read: the page then shows the plain link. A refresh
 * that fails keeps the last reading.
 *
 * The conversations on its lines are a second read, made only while work is still to come on it.
 * A check's log is read when a person opens it or sends it.
 */
export class IssuePullView {
  readonly request = new RequestAnswer<GitHubPullDetailWire>()
  readonly threadsRequest = new RequestAnswer<IssuePullThreads>()
  private readonly logs = observable.map<string, RequestAnswer<string>>({}, { deep: false })
  /** What was sent from this page, and what is on its way. */
  private readonly sends = observable.map<string, 'sending' | 'sent'>()
  private readonly refreshes: AnswerRefresh

  constructor(
    readonly url: string,
    private readonly ports: IssuePullPorts,
  ) {
    this.refreshes = new AnswerRefresh(() => this.load(), ports.refreshSignal)
  }

  open(): void {
    if (parseGitHubItemUrl(this.url)?.kind === 'pull') this.refreshes.open()
  }
  refresh(): void {
    this.refreshes.refresh()
  }

  @lazy get pull(): GitHubPullDetailWire | undefined {
    return this.request.answer
  }
  @lazy get state(): IssuePullState | undefined {
    return this.pull?.state
  }
  @lazy get loading(): boolean {
    return this.request.loading || this.threadsRequest.loading
  }
  /** Work is still to come on it, so its checks and review matter. */
  @lazy get unfinished(): boolean {
    return this.state === 'open' || this.state === 'draft'
  }
  /** "2 failing, 1 running, 14 passing". */
  @lazy get checksText(): string | undefined {
    const checks = this.unfinished ? this.pull?.checks : undefined
    if (!checks) return undefined
    const parts = [
      checks.failed ? `${checks.failed} failing` : '',
      checks.pending ? `${checks.pending} running` : '',
      checks.passed ? `${checks.passed} passing` : '',
    ].filter(Boolean)
    return parts.length > 0 ? `Checks: ${parts.join(', ')}` : 'No checks'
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
  @lazy get failing(): readonly GitHubCheckWire[] {
    if (!this.unfinished) return []
    return this.pull?.checkRuns.filter((run) => run.state === 'failing') ?? []
  }
  /** Unresolved conversations on lines. */
  @lazy get threads(): readonly GitHubThreadWire[] {
    return this.unfinished ? (this.threadsRequest.answer?.threads ?? []) : []
  }
  /** Comments and reviews with words in them, newest first. */
  @lazy get comments(): readonly GitHubCommentWire[] {
    if (!this.unfinished) return []
    return this.pull?.comments.filter((comment) => comment.body.trim() !== '').reverse() ?? []
  }

  /** The log of a check: asked for once, and again after a failure. */
  openLog(check: GitHubCheckWire): RequestAnswer<string> | undefined {
    const job = gitHubActionsJob(check.url)
    if (job === undefined) return undefined
    const key = check.url as string
    let log = this.logs.get(key)
    if (!log) {
      log = new RequestAnswer<string>()
      this.logs.set(key, log)
    }
    if (log.answer === undefined && !log.loading) void this.loadLog(log, job)
    return log
  }
  logOf(check: GitHubCheckWire): RequestAnswer<string> | undefined {
    return check.url ? this.logs.get(check.url) : undefined
  }
  private async loadLog(log: RequestAnswer<string>, job: number): Promise<void> {
    await log.load(async () => {
      const answer = await this.ports.readLog(job)
      if (answer.github.state !== 'ready') throw new Error('The log could not be read.')
      return answer.log
    })
  }

  sendState(key: string): 'sending' | 'sent' | undefined {
    return this.sends.get(key)
  }
  /** A run of a check has its own address, so a new failure can be sent again. */
  checksKey(checks: readonly GitHubCheckWire[]): string {
    return `checks:${checks.map((check) => check.url ?? check.name).join(' ')}`
  }
  /** A reply makes it something new to send. */
  threadKey(thread: GitHubThreadWire): string {
    return `thread:${thread.id}:${thread.comments.at(-1)?.url ?? thread.comments.length}`
  }
  commentKey(comment: GitHubCommentWire): string {
    return `comment:${comment.url ?? `${comment.author}:${comment.createdAt}`}`
  }

  /** Asks the agent to fix these checks, with the logs that can be read. */
  async sendChecks(checks: readonly GitHubCheckWire[]): Promise<void> {
    await this.sendOnce(this.checksKey(checks), async (pull) => {
      const failed = await Promise.all(
        checks.map(async (check, index): Promise<FailedCheck> => {
          const job = index < LOGS_SENT ? gitHubActionsJob(check.url) : undefined
          const known = this.logOf(check)?.answer
          const log =
            known ??
            (job === undefined
              ? null
              : await this.ports.readLog(job).then(
                  (answer) => answer.log || null,
                  // Without its log the agent still has the check's name and address.
                  () => null,
                ))
          return { name: check.name, url: check.url, log }
        }),
      )
      return failedChecksMessage(pull, failed)
    })
  }
  async sendThread(thread: GitHubThreadWire): Promise<void> {
    const last = thread.comments.at(-1)
    if (!last) return
    await this.sendOnce(this.threadKey(thread), async (pull) =>
      reviewCommentMessage(pull, {
        author: last.author,
        body: last.body,
        url: last.url,
        path: thread.path,
        line: thread.line,
        earlier: thread.comments.slice(0, -1),
      }),
    )
  }
  async sendComment(comment: GitHubCommentWire): Promise<void> {
    await this.sendOnce(this.commentKey(comment), async (pull) =>
      reviewCommentMessage(pull, comment),
    )
  }

  private async sendOnce(
    key: string,
    body: (pull: { url: string; branch: string }) => Promise<string>,
  ): Promise<void> {
    const pull = this.pull
    if (!pull || this.sends.get(key) === 'sending') return
    runInAction(() => this.sends.set(key, 'sending'))
    try {
      await this.ports.send(await body({ url: this.url, branch: pull.headBranch }), key)
      runInAction(() => this.sends.set(key, 'sent'))
    } catch (error) {
      runInAction(() => this.sends.delete(key))
      throw error
    }
  }

  private async load(): Promise<void> {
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
    // The page closed, or the pull request is another repository's or over.
    if (!this.unfinished || this.request.error) return
    await this.threadsRequest.load(async () => {
      const { github, threads, more } = await this.ports.readThreads(asked.number)
      if (github.state !== 'ready') throw new Error('The review comments could not be read.')
      return { threads, more }
    })
  }

  @action close(): void {
    this.refreshes.close()
    this.request.close()
    this.threadsRequest.close()
    for (const log of this.logs.values()) log.close()
    this.logs.clear()
    this.sends.clear()
  }
}
