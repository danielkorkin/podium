/**
 * A PROJECT'S GITHUB, READ THROUGH THE MACHINE'S `gh`. Each question is one `gh` process in the
 * checked checkout; gh picks the repository from the checkout's remotes and uses its own login.
 * Nothing here writes to GitHub, keeps an answer or asks for the login's state up front: what gh
 * says when it fails is what tells a missing CLI, a missing login and a missing remote apart.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import {
  GITHUB_BODY_MAX_CHARS,
  GITHUB_DETAIL_LIST_MAX,
  GITHUB_LIST_MAX,
  type GitHubChecksWire,
  type GitHubCheckWire,
  type GitHubCommentWire,
  type GitHubIssueSummaryWire,
  type GitHubLabelWire,
  type GitHubPullSummaryWire,
  type GitHubReadStateWire,
  MACHINE_QUERY_KINDS as K,
  machineQueryAnswerBytes,
  type QueryAnswer,
} from '@podium/protocol'
import { QueryFailure } from './machine-queries/kinds'

const execFileAsync = promisify(execFile)

/** Inside the kinds' 35 s, so a slow GitHub is answered with a sentence. */
const GH_TIMEOUT_MS = 30_000
const GH_MAX_BUFFER_BYTES = 32 * 1024 * 1024
const FAILURE_MAX_CHARS = 300
/**
 * Pull requests per list. GitHub reads every check of every one: 50 took up to 11 s and 100 often
 * ended in a 502 or 504 on busy repositories, while 30 took 2 to 5 s.
 */
export const GITHUB_PULLS_LISTED = 30

export interface GhExecOptions {
  readonly cwd: string
  readonly env: NodeJS.ProcessEnv
  readonly timeout: number
  readonly maxBuffer: number
  readonly signal: AbortSignal
}
/** Runs `gh`; rejects as node's `execFile` does (`code`, `killed`, `stderr`). */
export type GhExec = (args: readonly string[], options: GhExecOptions) => Promise<string>

const liveExec: GhExec = async (args, options) =>
  (await execFileAsync('gh', [...args], { ...options, encoding: 'utf8' })).stdout

export interface GitHubReadContext {
  /** The checked folder. */
  readonly cwd: string
  readonly signal: AbortSignal
  readonly exec?: GhExec
}

function ghEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GH_PROMPT_DISABLED: '1',
    GIT_TERMINAL_PROMPT: '0',
    GH_PAGER: 'cat',
    NO_COLOR: '1',
    LC_ALL: 'C',
    LANG: 'C',
  }
  // These would read another repository, colour the JSON or print requests into the errors.
  for (const name of ['GH_REPO', 'GH_FORCE_TTY', 'CLICOLOR_FORCE', 'GH_DEBUG', 'DEBUG']) {
    delete env[name]
  }
  return env
}

type Failure = Error & { code?: unknown; killed?: boolean; stderr?: unknown }
type NotReady = Exclude<GitHubReadStateWire, { state: 'ready' }>
type Asked = { ok: true; stdout: string } | { ok: false; notFound: true } | NotReadyAnswer
type NotReadyAnswer = { ok: false; notFound: false; github: NotReady }

const READY = { state: 'ready' } as const
const TOO_LARGE = 'This diff is too large to show here. Open it on GitHub.'

const failed = (message: string): NotReady => ({ state: 'failed', message })

function failureSentence(stderr: string): string {
  if (/Could not resolve to a Repository/i.test(stderr)) {
    return 'GitHub has no such repository, or the account on this machine may not see it.'
  }
  if (/repository has disabled issues/i.test(stderr)) {
    return 'Issues are turned off for this repository on GitHub.'
  }
  if (/Unknown JSON field|unknown flag/i.test(stderr)) {
    return 'The GitHub CLI (gh) on this machine is too old. Update it and try again.'
  }
  if (/HTTP 50[234]\b/.test(stderr)) return 'GitHub did not answer in time. Try again.'
  const line = stderr
    .split('\n')
    .map((text) => text.trim())
    .find((text) => text !== '')
  if (!line) return 'The GitHub CLI (gh) stopped without saying why.'
  return line
    .replace(/^GraphQL: /, '')
    .replace(/\s*\(https?:\/\/[^)]*\)/g, '')
    .replace(/\b(?:gh[a-z]_|github_pat_)\w+/g, '[hidden]')
    .slice(0, FAILURE_MAX_CHARS)
}

/** What a failed `gh` means. The sentences and exit codes are those of gh 2.100. */
function classify(error: Failure, cwd: string): Exclude<Asked, { ok: true }> {
  const notReady = (github: NotReady): NotReadyAnswer => ({ ok: false, notFound: false, github })
  if (error.code === 'ENOENT') {
    // A folder that is gone fails to start with the same code as a missing program.
    return notReady(existsSync(cwd) ? { state: 'missing' } : failed('The folder is gone.'))
  }
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
    return notReady(failed("GitHub's answer is too large to read."))
  }
  if (error.killed === true) return notReady(failed('GitHub did not answer in time. Try again.'))
  const stderr = String(error.stderr ?? '')
  if (error.code === 4 || /HTTP 401\b/.test(stderr)) return notReady({ state: 'logged-out' })
  if (
    /no git remotes found|none of the git remotes configured for this repository point to a known GitHub host/i.test(
      stderr,
    )
  ) {
    return notReady({ state: 'no-repository' })
  }
  if (/Could not resolve to (?:a PullRequest|an issue or pull request|an Issue)\b/i.test(stderr)) {
    return { ok: false, notFound: true }
  }
  return notReady(failed(failureSentence(stderr)))
}

async function gh(
  args: readonly string[],
  ctx: GitHubReadContext,
  maxBuffer = GH_MAX_BUFFER_BYTES,
): Promise<Asked> {
  ctx.signal.throwIfAborted()
  try {
    const stdout = await (ctx.exec ?? liveExec)(args, {
      cwd: ctx.cwd,
      env: ghEnv(),
      timeout: GH_TIMEOUT_MS,
      maxBuffer,
      signal: ctx.signal,
    })
    return { ok: true, stdout }
  } catch (error) {
    ctx.signal.throwIfAborted()
    const failure = error as Failure
    if (
      args[1] === 'diff' &&
      (failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ||
        /HTTP 406\b|too_large/.test(String(failure.stderr ?? '')))
    ) {
      throw new QueryFailure(TOO_LARGE, 'result-too-large')
    }
    return classify(failure, ctx.cwd)
  }
}

// GitHub's JSON is read field by field: a missing or new value falls back, never throws.

type Row = Readonly<Record<string, unknown>>

const row = (value: unknown): Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Row) : {}
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.map(row) : [])
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const count = (value: unknown): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
const webUrl = (value: unknown): string | null =>
  typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null

function parseJson(stdout: string): unknown {
  try {
    return JSON.parse(stdout)
  } catch {
    return undefined
  }
}

/** gh writes an app as `app/name`, and a deleted account as an empty login. */
const login = (value: unknown): string | null =>
  text(row(value).login).replace(/^app\//, '') || null

function cutBody(value: unknown): { body: string; truncated: boolean } {
  const body = text(value)
  if (body.length <= GITHUB_BODY_MAX_CHARS) return { body, truncated: false }
  // Never end on half of a surrogate pair.
  const cut = body.slice(0, GITHUB_BODY_MAX_CHARS).replace(/[\ud800-\udbff]$/, '')
  return { body: cut, truncated: true }
}

const labels = (value: unknown): GitHubLabelWire[] =>
  rows(value)
    .filter((label) => text(label.name) !== '')
    .slice(0, GITHUB_DETAIL_LIST_MAX)
    .map((label) => ({
      name: text(label.name),
      color: /^[0-9a-f]{6}$/i.test(text(label.color)) ? text(label.color) : 'ededed',
    }))

function checkState(check: Row): GitHubCheckWire['state'] {
  const isStatus = check.context !== undefined
  if (!isStatus && check.status !== 'COMPLETED') return 'pending'
  switch (isStatus ? check.state : check.conclusion) {
    case 'PENDING':
    case 'EXPECTED':
      return 'pending'
    case 'SUCCESS':
      return 'passing'
    case 'NEUTRAL':
    case 'SKIPPED':
      return 'skipped'
    default:
      return 'failing'
  }
}

/** Both of GitHub's kinds of check: a check run, and an older commit status (`context`). */
const checkRuns = (value: unknown): GitHubCheckWire[] =>
  rows(value).flatMap((check) => {
    const own = text(check.name) || text(check.context)
    if (own === '') return []
    const workflow = text(check.workflowName)
    return {
      name: workflow === '' ? own : `${workflow} / ${own}`,
      state: checkState(check),
      url: webUrl(check.detailsUrl) ?? webUrl(check.targetUrl),
    }
  })

function checksSummary(checks: readonly GitHubCheckWire[]): GitHubChecksWire {
  const of = (state: GitHubCheckWire['state']) => checks.filter((c) => c.state === state).length
  const [passed, failing, pending] = [of('passing'), of('failing'), of('pending')]
  return {
    state: failing > 0 ? 'failing' : pending > 0 ? 'pending' : passed > 0 ? 'passing' : 'none',
    passed,
    failed: failing,
    pending,
  }
}

/** The fields a pull request and an issue share; undefined for a row that names neither. */
function item(value: Row) {
  const number = count(value.number)
  const url = webUrl(value.url)
  if (number === 0 || url === null) return undefined
  return {
    number,
    url,
    title: text(value.title),
    author: login(value.author),
    updatedAt: text(value.updatedAt),
    labels: labels(value.labels),
  }
}

function pullState(value: Row): GitHubPullSummaryWire['state'] {
  if (value.state === 'MERGED') return 'merged'
  if (value.state === 'CLOSED') return 'closed'
  return value.isDraft === true ? 'draft' : 'open'
}

const REVIEW_DECISIONS: Readonly<Record<string, GitHubPullSummaryWire['review']>> = {
  REVIEW_REQUIRED: 'required',
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes-requested',
}

function pullSummary(value: Row): GitHubPullSummaryWire | undefined {
  const shared = item(value)
  return (
    shared && {
      ...shared,
      state: pullState(value),
      headBranch: text(value.headRefName),
      baseBranch: text(value.baseRefName),
      fromFork: value.isCrossRepository === true,
      review: REVIEW_DECISIONS[text(value.reviewDecision)] ?? 'none',
      checks: checksSummary(checkRuns(value.statusCheckRollup)),
    }
  )
}

function issueSummary(value: Row): GitHubIssueSummaryWire | undefined {
  const shared = item(value)
  const reason = text(value.stateReason)
  return (
    shared && {
      ...shared,
      state:
        value.state !== 'CLOSED'
          ? 'open'
          : reason === 'NOT_PLANNED' || reason === 'DUPLICATE'
            ? 'not-planned'
            : 'completed',
      assignees: rows(value.assignees)
        .flatMap((person) => login(person) ?? [])
        .slice(0, GITHUB_DETAIL_LIST_MAX),
    }
  )
}

const REVIEW_STATES: Readonly<Record<string, NonNullable<GitHubCommentWire['review']>>> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes-requested',
  DISMISSED: 'dismissed',
}

/** Comments and submitted reviews, oldest first; undated entries sort as oldest. */
function discussion(value: Row): GitHubCommentWire[] {
  const comments = rows(value.comments).map((comment) => ({
    author: login(comment.author),
    ...cutBody(comment.body),
    createdAt: text(comment.createdAt),
    url: webUrl(comment.url),
  }))
  const reviews = rows(value.reviews)
    .filter((review) => text(review.state) !== '' && review.state !== 'PENDING')
    .map((review) => ({
      author: login(review.author),
      ...cutBody(review.body),
      createdAt: text(review.submittedAt),
      url: webUrl(review.url),
      review: REVIEW_STATES[text(review.state)] ?? ('commented' as const),
    }))
    // A review that only carries comments on lines has nothing of its own to show.
    .filter((review) => review.review !== 'commented' || review.body.trim() !== '')
  return [...comments, ...reviews].sort((a, b) =>
    a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0,
  )
}

/** The newest comments that fit in `bytes`, still oldest first. */
function newestThatFit(all: readonly GitHubCommentWire[], bytes: number) {
  const newest = all.slice(-GITHUB_DETAIL_LIST_MAX)
  let from = newest.length
  let left = bytes
  while (from > 0) {
    left -= machineQueryAnswerBytes(newest[from - 1]) + 1
    if (left < 0) break
    from -= 1
  }
  const comments = newest.slice(from)
  return { comments, commentsTruncated: comments.length < all.length }
}

/**
 * A person's search, made safe to put beside gh's own `repo:` filter. The machine's login may see
 * other private repositories, and an unmatched bracket or quote, or a `repo:` of its own under an
 * older gh, would search them all.
 */
export function boundedSearch(search: string | undefined): string {
  let query = (search ?? '').replace(/[\s\\\p{Cc}]+/gu, ' ')
  if ((query.split('"').length - 1) % 2 === 1) query = query.replaceAll('"', ' ')
  query = query.replace(/"[^"]*"/g, (quoted) => quoted.replace(/[()]/g, ' '))
  query = query.replace(
    /(^|[\s(])[-+]?(?:repo|org|user|owner|enterprise):(?:"[^"]*"|[^\s()]*)/gi,
    '$1',
  )
  let depth = 0
  for (const char of query) {
    if (char === '(') depth += 1
    if (char === ')') depth -= 1
    if (depth < 0) break
  }
  if (depth !== 0) query = query.replace(/[()]/g, ' ')
  return query.replace(/\s+/g, ' ').trim()
}

async function list<T>(
  args: readonly string[],
  search: string,
  limit: number,
  read: (value: Row) => T | undefined,
  ctx: GitHubReadContext,
): Promise<{ github: GitHubReadStateWire; items: T[]; more: boolean }> {
  const asked = await gh(
    // One argument, so a search that starts with a dash is never read as an option.
    [...args, '--limit', String(limit + 1), ...(search === '' ? [] : [`--search=${search}`])],
    ctx,
  )
  if (!asked.ok) {
    const github = asked.notFound ? failed('GitHub could not answer this list.') : asked.github
    return { github, items: [], more: false }
  }
  const parsed = parseJson(asked.stdout)
  if (!Array.isArray(parsed)) {
    return { github: failed("GitHub's answer could not be read."), items: [], more: false }
  }
  const items = parsed.slice(0, limit).flatMap((value) => read(row(value)) ?? [])
  // A search for pull requests among the issues answers empty rows, and more of those is nothing.
  let more = items.length > 0 && parsed.length > limit
  // Only a page of extreme titles and labels comes near the kinds' limit.
  while (machineQueryAnswerBytes(items) > K.githubPulls.maxAnswerBytes - 1024) {
    items.pop()
    more = true
  }
  return { github: READY, items, more }
}

const PULL_FIELDS =
  'number,title,state,isDraft,author,headRefName,baseRefName,url,updatedAt,reviewDecision,statusCheckRollup,labels,isCrossRepository'
const ISSUE_FIELDS = 'number,title,state,stateReason,author,labels,assignees,updatedAt,url'

export async function readGitHubPulls(
  request: { state: 'open' | 'merged' | 'closed'; search?: string | undefined },
  ctx: GitHubReadContext,
): Promise<QueryAnswer<typeof K.githubPulls>> {
  let search = boundedSearch(request.search)
  // gh counts a merged pull request as closed too.
  if (request.state === 'closed') search = `${search === '' ? '' : `(${search}) `}-is:merged`
  const { items, ...rest } = await list(
    ['pr', 'list', '--state', request.state, '--json', PULL_FIELDS],
    search,
    GITHUB_PULLS_LISTED,
    pullSummary,
    ctx,
  )
  return { ...rest, pulls: items }
}

export async function readGitHubIssues(
  request: { state: 'open' | 'closed'; search?: string | undefined },
  ctx: GitHubReadContext,
): Promise<QueryAnswer<typeof K.githubIssues>> {
  const { items, ...rest } = await list(
    ['issue', 'list', '--state', request.state, '--json', ISSUE_FIELDS],
    boundedSearch(request.search),
    GITHUB_LIST_MAX,
    issueSummary,
    ctx,
  )
  return { ...rest, issues: items }
}

async function view(
  what: 'pr' | 'issue',
  number: number,
  fields: string,
  ctx: GitHubReadContext,
): Promise<{ github: GitHubReadStateWire; value?: Row }> {
  const asked = await gh([what, 'view', String(number), '--json', fields], ctx)
  if (!asked.ok) return { github: asked.notFound ? READY : asked.github }
  const value = row(parseJson(asked.stdout))
  return item(value)
    ? { github: READY, value }
    : { github: failed("GitHub's answer could not be read.") }
}

export async function readGitHubPull(
  number: number,
  ctx: GitHubReadContext,
): Promise<QueryAnswer<typeof K.githubPull>> {
  const { github, value } = await view(
    'pr',
    number,
    `${PULL_FIELDS},body,createdAt,mergedAt,additions,deletions,changedFiles,mergeable,files,comments,reviews`,
    ctx,
  )
  const summary = value && pullSummary(value)
  if (!summary) return { github, pull: null }
  const base = {
    ...summary,
    ...cutBody(value.body),
    createdAt: text(value.createdAt),
    mergedAt: text(value.mergedAt) || null,
    additions: count(value.additions),
    deletions: count(value.deletions),
    changedFiles: count(value.changedFiles),
    mergeable:
      value.mergeable === 'MERGEABLE'
        ? ('yes' as const)
        : value.mergeable === 'CONFLICTING'
          ? ('conflicting' as const)
          : ('unknown' as const),
    checkRuns: checkRuns(value.statusCheckRollup).slice(0, GITHUB_DETAIL_LIST_MAX),
    files: rows(value.files)
      .filter((file) => text(file.path) !== '')
      .slice(0, GITHUB_DETAIL_LIST_MAX)
      .map((file) => ({
        path: text(file.path),
        additions: count(file.additions),
        deletions: count(file.deletions),
      })),
  }
  const room = K.githubPull.maxAnswerBytes - machineQueryAnswerBytes(base) - 1024
  return { github, pull: { ...base, ...newestThatFit(discussion(value), room) } }
}

export async function readGitHubIssue(
  number: number,
  ctx: GitHubReadContext,
): Promise<QueryAnswer<typeof K.githubIssue>> {
  const { github, value } = await view(
    'issue',
    number,
    `${ISSUE_FIELDS},body,createdAt,comments`,
    ctx,
  )
  const summary = value && issueSummary(value)
  // `gh issue view` answers a pull request's number with the pull request.
  if (!summary || /\/pull\/\d+$/.test(summary.url)) return { github, issue: null }
  const base = { ...summary, ...cutBody(value.body), createdAt: text(value.createdAt) }
  const room = K.githubIssue.maxAnswerBytes - machineQueryAnswerBytes(base) - 1024
  return { github, issue: { ...base, ...newestThatFit(discussion(value), room) } }
}

export async function readGitHubPullDiff(
  number: number,
  ctx: GitHubReadContext,
): Promise<QueryAnswer<typeof K.githubPullDiff>> {
  const { maxAnswerBytes } = K.githubPullDiff
  const asked = await gh(['pr', 'diff', String(number), '--color', 'never'], ctx, maxAnswerBytes)
  if (!asked.ok) return { github: asked.notFound ? READY : asked.github, diff: '' }
  const answer = { github: READY, diff: asked.stdout }
  if (machineQueryAnswerBytes(answer) > maxAnswerBytes) {
    throw new QueryFailure(TOO_LARGE, 'result-too-large')
  }
  return answer
}
