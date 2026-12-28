/**
 * ONE OPENING OF A PROJECT'S PULL REQUESTS, ISSUES AND BRANCHES.
 *
 * Every answer here is a request answer: read when its tab or item is first shown, read again on
 * the person's ask or when the window comes back, kept through a failed refresh, and dropped with
 * the view. Nothing enters the pool and nothing polls. GitHub and git are read separately, so a
 * missing `gh` never touches the Branches tab.
 */
import './requested-models'
import './synced-models'
import { lazy } from '@podium/mobx-helpers'
import type { MachineId } from '@podium/model'
import {
  type GitHubRepositoryRef,
  githubRepositoryFromOrigin,
  isFinished,
  machinePathsEqual,
  parseGitHubItemUrl,
} from '@podium/model/browser'
import type {
  GitBranchWire,
  GitHubIssueDetailWire,
  GitHubIssueSummaryWire,
  GitHubPullDetailWire,
  GitHubPullSummaryWire,
  GitHubReadStateWire,
} from '@podium/protocol'
import { action, compareShallow, observable } from 'mobx'
import { AnswerRefresh, type AnswerSignal } from './answer-refresh'
import { headerEntities } from './header-entities'
import { here } from './lookup'
import type { MobxPool } from './pool'
import { RequestAnswer } from './request-answer'

export type ProjectGitHubTab = 'pulls' | 'issues' | 'branches'
export type PullFilter = 'open' | 'merged' | 'closed'
export type IssueFilter = 'open' | 'closed'

/** Why GitHub has nothing to show for this project; each has its own way out. */
export type GitHubGate = 'missing' | 'logged-out' | 'no-repository'

interface Checkout {
  machineId?: MachineId
  root: string
  signal?: AbortSignal
}
interface GitHubReply {
  readonly github: GitHubReadStateWire
}

/** The reads this view makes; the client's `github` commands answer them. */
export interface ProjectGitHubPorts {
  pulls(
    args: Checkout & { state: PullFilter; search?: string },
  ): Promise<GitHubReply & { pulls: GitHubPullSummaryWire[]; more: boolean }>
  pull(
    args: Checkout & { number: number },
  ): Promise<GitHubReply & { pull: GitHubPullDetailWire | null }>
  pullDiff(args: Checkout & { number: number }): Promise<GitHubReply & { diff: string }>
  issues(
    args: Checkout & { state: IssueFilter; search?: string },
  ): Promise<GitHubReply & { issues: GitHubIssueSummaryWire[]; more: boolean }>
  issue(
    args: Checkout & { number: number },
  ): Promise<GitHubReply & { issue: GitHubIssueDetailWire | null }>
  branches(args: Checkout): Promise<{ branches: GitBranchWire[]; more: boolean }>
  /** The window came back. */
  focusSignal?: AnswerSignal
  /** The checkout changed on its machine. */
  checkoutSignal?: AnswerSignal
}

export interface ProjectGitHubSource {
  readonly machineId: MachineId | undefined
  readonly path: string
  readonly origin: string | null
}

/** A returning window or a revisited tab reads again only what is older than this. */
const FRESH_MS = 20_000

/** One question to the machine. A later read of it aborts the earlier one. */
export class MachineAnswer<T> extends RequestAnswer<T> {
  @observable accessor gate: GitHubGate | null = null
  @observable accessor readAt: number | null = null
  private request: AbortController | undefined

  constructor(private readonly read: (signal: AbortSignal) => Promise<GitHubReply & { value: T }>) {
    super()
  }

  /** Nothing to show yet, and no reason why. */
  @lazy get waiting(): boolean {
    return this.answer === undefined && this.error === null && this.gate === null
  }

  @action async ask(): Promise<void> {
    this.request?.abort()
    const request = new AbortController()
    this.request = request
    await this.load(
      async () => {
        const reply = await this.read(request.signal)
        if (reply.github.state === 'failed') throw new Error(reply.github.message)
        return reply
      },
      false,
      (reply) => {
        this.readAt = Date.now()
        this.gate =
          reply.github.state === 'ready' || reply.github.state === 'failed'
            ? null
            : reply.github.state
        // Rows already on screen stay when GitHub becomes unavailable.
        return this.gate === null ? reply.value : (this.answer as T)
      },
    )
  }

  /** Read again unless the answer is new or already on its way. */
  askIfStale(): Promise<void> | undefined {
    if (this.loading) return undefined
    if (this.error === null && this.readAt !== null && Date.now() - this.readAt < FRESH_MS)
      return undefined
    return this.ask()
  }

  @action override close(): void {
    this.request?.abort()
    super.close()
    this.gate = null
    this.readAt = null
  }
}

export interface GitHubList<Row> {
  readonly rows: readonly Row[]
  readonly more: boolean
}
interface ListedItem {
  readonly number: number
  readonly title: string
  readonly author: string | null
  readonly labels: readonly { readonly name: string }[]
  readonly headBranch?: string
}

const words = (row: ListedItem): string =>
  [`#${row.number}`, row.title, row.author, row.headBranch, ...row.labels.map((l) => l.name)]
    .filter(Boolean)
    .join('\n')
    .toLocaleLowerCase()

/** The pull requests tab or the issues tab: a filter, a search, a list and the item being read. */
export class GitHubItemsView<Row extends ListedItem, Item, Filter extends string> {
  @observable accessor filter: Filter
  /** What the search field holds: it narrows the loaded rows at once. */
  @observable accessor query = ''
  /** The search GitHub was asked; empty for the plain list. */
  @observable accessor searched = ''
  /** The item being read. */
  @observable accessor opened: number | null = null
  private readonly lists = observable.map<string, MachineAnswer<GitHubList<Row>>>(undefined, {
    deep: false,
  })
  private readonly items = observable.map<number, MachineAnswer<Item | null>>(undefined, {
    deep: false,
  })

  constructor(
    filter: Filter,
    /** The item to read as soon as the view opens. */
    opened: number | null,
    private readonly ports: {
      list(
        filter: Filter,
        search: string,
        signal: AbortSignal,
      ): Promise<GitHubReply & { value: GitHubList<Row> }>
      item(number: number, signal: AbortSignal): Promise<GitHubReply & { value: Item | null }>
    },
  ) {
    this.filter = filter
    this.opened = opened
  }

  private listOf(filter: Filter, search: string): MachineAnswer<GitHubList<Row>> | undefined {
    return this.lists.get(`${filter}\n${search}`)
  }
  @lazy get list(): MachineAnswer<GitHubList<Row>> | undefined {
    return this.listOf(this.filter, this.searched)
  }
  /** The plain list of one filter, if it was read. */
  loaded(filter: Filter): readonly Row[] | undefined {
    return this.listOf(filter, '')?.answer?.rows
  }
  @lazy get item(): MachineAnswer<Item | null> | undefined {
    return this.opened === null ? undefined : this.items.get(this.opened)
  }
  /** The loaded rows that match what is typed; undefined before the first answer. */
  @lazy({ equals: compareShallow }) get rows(): readonly Row[] | undefined {
    const rows = this.list?.answer?.rows
    const typed = this.query.trim().toLocaleLowerCase()
    if (!rows || !typed || typed === this.searched.toLocaleLowerCase()) return rows
    return rows.filter((row) => words(row).includes(typed))
  }

  /** Show the current list, reading it if it is missing or old. */
  @action show(): void {
    const key = `${this.filter}\n${this.searched}`
    let list = this.lists.get(key)
    if (!list) {
      const { filter, searched } = this
      list = new MachineAnswer((signal) => this.ports.list(filter, searched, signal))
      this.lists.set(key, list)
    }
    void list.askIfStale()
  }
  @action setFilter(filter: Filter): void {
    if (filter === this.filter) return
    this.filter = filter
    this.show()
  }
  @action setQuery(query: string): void {
    this.query = query
    if (this.searched && query.trim() !== this.searched) {
      this.searched = ''
      this.show()
    }
  }
  /** Ask GitHub for what is typed. */
  @action search(): void {
    this.searched = this.query.trim()
    this.show()
  }
  @action open(number: number): void {
    this.opened = number
    let item = this.items.get(number)
    if (!item) {
      item = new MachineAnswer((signal) => this.ports.item(number, signal))
      this.items.set(number, item)
    }
    void item.askIfStale()
  }
  @action back(): void {
    this.opened = null
  }
  /** Read what is on screen again. */
  refresh(onlyStale = false): Promise<unknown> {
    return Promise.all(
      [this.list, this.item].map((answer) => (onlyStale ? answer?.askIfStale() : answer?.ask())),
    )
  }
  @action close(): void {
    for (const list of this.lists.values()) list.close()
    for (const item of this.items.values()) item.close()
    this.lists.clear()
    this.items.clear()
  }
}

/** The branch of a remote-tracking name: `origin/fix/login` is `fix/login`. */
const withoutRemote = (name: string): string => name.slice(name.indexOf('/') + 1)

/** The project's local branches, and its remote ones that have no local copy. */
export class BranchesView {
  @observable accessor query = ''
  @observable accessor showRemote = false
  readonly list: MachineAnswer<GitHubList<GitBranchWire>>

  constructor(read: (signal: AbortSignal) => ReturnType<ProjectGitHubPorts['branches']>) {
    this.list = new MachineAnswer(async (signal) => {
      const { branches, more } = await read(signal)
      return { github: { state: 'ready' }, value: { rows: branches, more } }
    })
  }

  @lazy({ equals: compareShallow }) private get local(): readonly GitBranchWire[] {
    return this.matching((this.list.answer?.rows ?? []).filter((branch) => !branch.remote))
  }
  /** Remote branches a local branch does not already stand for. */
  @lazy({ equals: compareShallow }) private get remoteOnly(): readonly GitBranchWire[] {
    const rows = this.list.answer?.rows ?? []
    const held = new Set(
      rows.flatMap((branch) =>
        branch.remote ? [] : [branch.name, ...(branch.upstream ? [branch.upstream] : [])],
      ),
    )
    return this.matching(
      rows.filter(
        (branch) =>
          branch.remote &&
          !held.has(branch.name) &&
          !held.has(withoutRemote(branch.name)) &&
          withoutRemote(branch.name) !== 'HEAD',
      ),
    )
  }
  private matching(rows: readonly GitBranchWire[]): readonly GitBranchWire[] {
    const typed = this.query.trim().toLocaleLowerCase()
    if (!typed) return rows
    return rows.filter((branch) =>
      `${branch.name}\n${branch.subject}\n${branch.author}`.toLocaleLowerCase().includes(typed),
    )
  }
  /** The checked-out branch first, then as git ordered them: newest commit first. */
  @lazy({ equals: compareShallow }) get localRows(): readonly GitBranchWire[] {
    return [
      ...this.local.filter((branch) => branch.current),
      ...this.local.filter((branch) => !branch.current),
    ]
  }
  @lazy({ equals: compareShallow }) get remoteRows(): readonly GitBranchWire[] {
    return this.showRemote ? this.remoteOnly : []
  }
  @lazy get remoteCount(): number {
    return this.remoteOnly.length
  }
  @action setQuery(query: string): void {
    this.query = query
  }
  @action toggleRemote(): void {
    this.showRemote = !this.showRemote
  }
}

/** A Podium task that belongs to a branch, a pull request or a GitHub issue. */
export interface MatchedTask {
  readonly id: string
  readonly finished: boolean
}
interface TaskIndex {
  readonly branches: ReadonlyMap<string, MatchedTask>
  readonly worktrees: ReadonlyMap<string, MatchedTask>
  readonly items: ReadonlyMap<string, MatchedTask>
}

/** GitHub compares repository names without case. */
const itemKey = (nameWithOwner: string, kind: 'issue' | 'pull', number: number): string =>
  `${nameWithOwner.toLowerCase()}/${kind}/${number}`
const itemKeyOf = (url: string | null | undefined): string | null => {
  const item = parseGitHubItemUrl(url)
  return item && itemKey(item.nameWithOwner, item.kind, item.number)
}

export class ProjectGitHubView {
  readonly repository: GitHubRepositoryRef | null
  readonly tabs: readonly ProjectGitHubTab[]
  @observable accessor tab: ProjectGitHubTab
  readonly pulls: GitHubItemsView<GitHubPullSummaryWire, GitHubPullDetailWire, PullFilter>
  readonly issues: GitHubItemsView<GitHubIssueSummaryWire, GitHubIssueDetailWire, IssueFilter>
  readonly branches: BranchesView
  /** The changes of the pull request being read are on screen. */
  @observable accessor diffOpen = false
  /** The file those changes open on; the first one when null. */
  @observable accessor diffPath: string | null = null
  private readonly diffs = observable.map<number, MachineAnswer<string>>(undefined, { deep: false })
  private readonly wake: AnswerRefresh
  private readonly checkoutChanges: AnswerRefresh

  constructor(
    private readonly source: ProjectGitHubSource,
    private readonly pool: MobxPool,
    private readonly ports: ProjectGitHubPorts,
    opening: { tab?: ProjectGitHubTab | undefined; item?: number | undefined } = {},
  ) {
    this.repository = githubRepositoryFromOrigin(source.origin)
    this.tabs = this.repository ? ['pulls', 'issues', 'branches'] : ['branches']
    const first = this.repository ? 'pulls' : 'branches'
    this.tab = opening.tab && this.tabs.includes(opening.tab) ? opening.tab : first
    const itemOf = (tab: ProjectGitHubTab) => (this.tab === tab ? (opening.item ?? null) : null)
    this.pulls = new GitHubItemsView('open' as PullFilter, itemOf('pulls'), {
      list: async (state, search, signal) => {
        const reply = await ports.pulls({ ...this.checkout(signal), state, search })
        return { github: reply.github, value: { rows: reply.pulls, more: reply.more } }
      },
      item: async (number, signal) => {
        const reply = await ports.pull({ ...this.checkout(signal), number })
        return { github: reply.github, value: reply.pull }
      },
    })
    this.issues = new GitHubItemsView('open' as IssueFilter, itemOf('issues'), {
      list: async (state, search, signal) => {
        const reply = await ports.issues({ ...this.checkout(signal), state, search })
        return { github: reply.github, value: { rows: reply.issues, more: reply.more } }
      },
      item: async (number, signal) => {
        const reply = await ports.issue({ ...this.checkout(signal), number })
        return { github: reply.github, value: reply.issue }
      },
    })
    this.branches = new BranchesView((signal) => ports.branches(this.checkout(signal)))
    this.wake = new AnswerRefresh(() => this.refresh(true), ports.focusSignal)
    this.checkoutChanges = new AnswerRefresh(() => this.branches.list.ask(), ports.checkoutSignal)
  }

  private checkout(signal: AbortSignal): Checkout {
    return {
      root: this.source.path,
      signal,
      ...(this.source.machineId === undefined ? {} : { machineId: this.source.machineId }),
    }
  }

  // Lifetime
  @action open(): void {
    this.wake.open({ initial: false })
    this.show(this.tab)
  }
  @action close(): void {
    this.wake.close()
    this.checkoutChanges.close()
    this.pulls.close()
    this.issues.close()
    this.branches.list.close()
    for (const diff of this.diffs.values()) diff.close()
    this.diffs.clear()
  }

  // Tabs
  /** The tab's list-and-item half; null on Branches. */
  @lazy get items(): this['pulls'] | this['issues'] | null {
    return this.tab === 'pulls' ? this.pulls : this.tab === 'issues' ? this.issues : null
  }
  /** Show a tab, reading it if it is missing or old. */
  @action show(tab: ProjectGitHubTab): void {
    this.tab = tab
    this.diffOpen = false
    if (tab === 'branches') {
      void this.branches.list.askIfStale()
      this.checkoutChanges.open({ initial: false })
    } else {
      this.items?.show()
      const opened = this.items?.opened
      if (opened != null) this.items?.open(opened)
    }
  }
  /** Go to one pull request or issue, from another tab. */
  @action go(tab: 'pulls' | 'issues', number: number): void {
    this.show(tab)
    this.items?.open(number)
  }
  /** The answer whose age and loading state the header shows. */
  @lazy get current(): MachineAnswer<unknown> | undefined {
    return this.tab === 'branches'
      ? this.branches.list
      : ((this.items?.list ?? undefined) as MachineAnswer<unknown> | undefined)
  }
  @lazy get loading(): boolean {
    return (
      this.current?.loading === true ||
      this.items?.item?.loading === true ||
      (this.diffOpen && this.diff?.loading === true)
    )
  }
  /** Read what is on screen again. */
  refresh(onlyStale = false): Promise<unknown> {
    if (this.tab === 'branches')
      return Promise.resolve(onlyStale ? this.branches.list.askIfStale() : this.branches.list.ask())
    return Promise.all([
      this.items?.refresh(onlyStale),
      this.diffOpen && !onlyStale ? this.diff?.ask() : undefined,
    ])
  }

  // The pull request's changes
  @lazy get diff(): MachineAnswer<string> | undefined {
    return this.pulls.opened === null ? undefined : this.diffs.get(this.pulls.opened)
  }
  @action openDiff(path: string | null = null): void {
    const number = this.pulls.opened
    if (number === null) return
    this.diffPath = path
    this.diffOpen = true
    let diff = this.diffs.get(number)
    if (!diff) {
      diff = new MachineAnswer(async (signal) => {
        const reply = await this.ports.pullDiff({ ...this.checkout(signal), number })
        return { github: reply.github, value: reply.diff }
      })
      this.diffs.set(number, diff)
    }
    void diff.askIfStale()
  }
  /** One step back: the changes, then the item. False when there is nothing to leave. */
  @action back(): boolean {
    if (this.diffOpen) {
      this.diffOpen = false
      return true
    }
    if (this.items === null || this.items.opened === null) return false
    this.items.back()
    return true
  }

  // Podium's own records
  @lazy get machineName(): string {
    const id = this.source.machineId
    return (id && here(this.pool.model('machine', id))?.name) || 'the project’s machine'
  }
  /** The repository's path as its tasks name it, which may be another machine's checkout. */
  @lazy({ equals: compareShallow }) private get projectPaths(): readonly string[] {
    const { path, machineId } = this.source
    const paths = [path]
    for (const id of this.pool.queries.repoIds()) {
      const scans = headerEntities(this.pool).members('repo', id, 'scans')
      const held = scans.some((scanId) => {
        const scan = here(this.pool.model('repository', scanId))
        return (
          scan !== undefined &&
          machinePathsEqual(scan.path, path) &&
          (machineId === undefined || scan.machineId === machineId)
        )
      })
      const repo = held ? here(this.pool.model('repo', id)) : undefined
      if (repo?.path) paths.push(repo.path)
    }
    return paths
  }
  /** This project's tasks on the device, by the branch, checkout and GitHub item they name. */
  @lazy private get tasks(): TaskIndex {
    const branches = new Map<string, MatchedTask>()
    const worktrees = new Map<string, MatchedTask>()
    const items = new Map<string, MatchedTask>()
    // Unfinished work wins over finished work, then the newer task.
    const place = (
      into: Map<string, MatchedTask>,
      key: string | null | undefined,
      task: MatchedTask,
    ) => {
      if (!key) return
      const held = into.get(key)
      if (!held || (held.finished && !task.finished)) into.set(key, task)
    }
    const tasks = this.pool.queries
      .ids({ kind: 'boardIssues', projectPaths: this.projectPaths })
      .flatMap((id) => {
        const issue = here(this.pool.model('issue', id))
        return issue ? [issue] : []
      })
      .sort((a, b) => b.seq - a.seq)
    for (const issue of tasks) {
      const task = { id: issue.id, finished: isFinished(issue) }
      place(branches, issue.branch, task)
      place(worktrees, issue.worktreePath === issue.repoPath ? null : issue.worktreePath, task)
      for (const url of [issue.prUrl, issue.githubIssueUrl]) place(items, itemKeyOf(url), task)
    }
    return { branches, worktrees, items }
  }
  private itemTask(kind: 'issue' | 'pull', url: string, number: number): MatchedTask | undefined {
    const key =
      itemKeyOf(url) ??
      (this.repository ? itemKey(this.repository.nameWithOwner, kind, number) : null)
    return key === null ? undefined : this.tasks.items.get(key)
  }
  taskOfPull(
    pull: Pick<GitHubPullSummaryWire, 'url' | 'number' | 'fromFork' | 'headBranch'>,
  ): MatchedTask | undefined {
    return (
      this.itemTask('pull', pull.url, pull.number) ??
      (pull.fromFork ? undefined : this.tasks.branches.get(pull.headBranch))
    )
  }
  taskOfIssue(issue: Pick<GitHubIssueSummaryWire, 'url' | 'number'>): MatchedTask | undefined {
    return this.itemTask('issue', issue.url, issue.number)
  }
  taskOfBranch(branch: GitBranchWire): MatchedTask | undefined {
    return (
      (branch.worktreePath ? this.tasks.worktrees.get(branch.worktreePath) : undefined) ??
      this.tasks.branches.get(branch.remote ? withoutRemote(branch.name) : branch.name)
    )
  }
  /** The branch's open pull request, when the open list was read; nothing is read for it. */
  pullOfBranch(branch: GitBranchWire): GitHubPullSummaryWire | undefined {
    const name = branch.remote ? withoutRemote(branch.name) : branch.name
    return this.pulls.loaded('open')?.find((pull) => !pull.fromFork && pull.headBranch === name)
  }
}

// Characters that reorder or hide text, so a person could not review what an agent will read.
const HIDDEN = /[\u200b\u202a-\u202e\u2060-\u2069\ufeff\u{e0000}-\u{e007f}]/gu
const plain = (text: string): string => text.replace(HIDDEN, '')

/**
 * What a new task starts from for a GitHub issue. The issue's text comes from a stranger and an
 * agent will read it, so it is quoted whole and named as GitHub's.
 */
export function taskFromGitHubIssue(
  issue: Pick<GitHubIssueDetailWire, 'number' | 'title' | 'url' | 'author' | 'body' | 'truncated'>,
  repository: GitHubRepositoryRef,
): { title: string; description: string; githubIssueUrl: string } {
  const url = itemKeyOf(issue.url) ? issue.url : `${repository.url}/issues/${issue.number}`
  const named = parseGitHubItemUrl(url)?.nameWithOwner ?? repository.nameWithOwner
  const by = issue.author ? ` by ${plain(issue.author).replace(/\s+/g, ' ')}` : ''
  const body = plain(issue.body).trim()
  const quoted = body
    ? body
        .split(/\r\n|[\n\r\u2028\u2029]/)
        .map((line) => `> ${line}`.trimEnd())
        .join('\n')
    : '> (no description)'
  return {
    title: plain(issue.title).replace(/\s+/g, ' ').trim(),
    description: [
      `From GitHub issue ${named}#${issue.number}${by}:`,
      issue.truncated ? `${quoted}\n>\n> (cut here; the rest is on GitHub)` : quoted,
      url,
    ].join('\n\n'),
    githubIssueUrl: url,
  }
}
