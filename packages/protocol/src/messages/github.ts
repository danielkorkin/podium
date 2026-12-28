import { boundedArray } from '@podium/model'
import { z } from 'zod'

/** Public GitHub CLI readiness. Authentication material never crosses this boundary. */
export const GitHubCliStatusWire = z.discriminatedUnion('state', [
  z.object({ state: z.literal('missing') }),
  z.object({ state: z.literal('logged-out') }),
  z.object({ state: z.literal('ready'), login: z.string().min(1).optional() }),
])
export type GitHubCliStatusWire = z.infer<typeof GitHubCliStatusWire>

/** A repository the current `gh` account may clone. */
export const GitHubRepositoryWire = z.object({
  nameWithOwner: z.string().min(3),
  description: z.string().nullable(),
  isPrivate: z.boolean(),
  url: z.string().url(),
  pushedAt: z.string().datetime().nullable(),
})
export type GitHubRepositoryWire = z.infer<typeof GitHubRepositoryWire>

/**
 * A PROJECT'S GITHUB, READ WHEN A SCREEN ASKS. The machine's own `gh` login answers inside the
 * checkout, so the repository is the one its remotes name and no token crosses this boundary.
 * Nothing here is saved or polled: GitHub stays the only home of these facts.
 */

/** The most pull requests or issues one list answers with. */
export const GITHUB_LIST_MAX = 100
/** The most comments, reviews, checks, files, labels or people one item carries. */
export const GITHUB_DETAIL_LIST_MAX = 300
/** The most characters of one description or comment; longer text is cut and `truncated` is set. */
export const GITHUB_BODY_MAX_CHARS = 65_536

/**
 * Whether GitHub could be read here. Everything but `ready` is an ordinary state of a project, not
 * an error: `no-repository` is a checkout with no GitHub remote. `failed` carries a sentence.
 */
export const GitHubReadStateWire = z.discriminatedUnion('state', [
  z.object({ state: z.literal('ready') }),
  z.object({ state: z.literal('missing') }),
  z.object({ state: z.literal('logged-out') }),
  z.object({ state: z.literal('no-repository') }),
  z.object({ state: z.literal('failed'), message: z.string() }),
])
export type GitHubReadStateWire = z.infer<typeof GitHubReadStateWire>

/** `color` is GitHub's six hexadecimal digits, without the `#`. */
export const GitHubLabelWire = z.object({ name: z.string(), color: z.string() })
export type GitHubLabelWire = z.infer<typeof GitHubLabelWire>

/** All checks of a pull request's head as one word; `none` when it has none. */
export const GitHubChecksWire = z.object({
  state: z.enum(['none', 'pending', 'passing', 'failing']),
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
})
export type GitHubChecksWire = z.infer<typeof GitHubChecksWire>

export const GitHubPullSummaryWire = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  url: z.string(),
  state: z.enum(['open', 'draft', 'merged', 'closed']),
  author: z.string().nullable(),
  headBranch: z.string(),
  baseBranch: z.string(),
  /** The head is in a fork, so its branch name says nothing about a branch here. */
  fromFork: z.boolean(),
  updatedAt: z.string(),
  review: z.enum(['none', 'required', 'approved', 'changes-requested']),
  checks: GitHubChecksWire,
  labels: boundedArray(GitHubLabelWire, GITHUB_DETAIL_LIST_MAX),
})
export type GitHubPullSummaryWire = z.infer<typeof GitHubPullSummaryWire>

export const GitHubCheckWire = z.object({
  name: z.string(),
  state: z.enum(['pending', 'passing', 'failing', 'skipped']),
  url: z.string().nullable(),
})
export type GitHubCheckWire = z.infer<typeof GitHubCheckWire>

/** A comment, or a submitted review when `review` is set. */
export const GitHubCommentWire = z.object({
  author: z.string().nullable(),
  body: z.string(),
  truncated: z.boolean(),
  createdAt: z.string(),
  url: z.string().nullable(),
  review: z.enum(['approved', 'changes-requested', 'commented', 'dismissed']).optional(),
})
export type GitHubCommentWire = z.infer<typeof GitHubCommentWire>

/** The most characters of one check's log; the end is kept. */
export const GITHUB_LOG_MAX_CHARS = 16_384
/** The most comments of one thread; the newest are kept. */
export const GITHUB_THREAD_COMMENTS_MAX = 50

/** An unresolved conversation on a line of a pull request. */
export const GitHubThreadWire = z.object({
  id: z.string(),
  path: z.string(),
  /** Null when the line is gone from the newest commit, or the comment is on the whole file. */
  line: z.number().int().positive().nullable(),
  outdated: z.boolean(),
  /** Oldest first. */
  comments: boundedArray(GitHubCommentWire, GITHUB_THREAD_COMMENTS_MAX),
})
export type GitHubThreadWire = z.infer<typeof GitHubThreadWire>

export const GitHubPullFileWire = z.object({
  path: z.string(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
})
export type GitHubPullFileWire = z.infer<typeof GitHubPullFileWire>

export const GitHubPullDetailWire = GitHubPullSummaryWire.extend({
  body: z.string(),
  truncated: z.boolean(),
  createdAt: z.string(),
  mergedAt: z.string().nullable(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  /** How many files changed; `files` may hold fewer. */
  changedFiles: z.number().int().nonnegative(),
  mergeable: z.enum(['yes', 'conflicting', 'unknown']),
  checkRuns: boundedArray(GitHubCheckWire, GITHUB_DETAIL_LIST_MAX),
  files: boundedArray(GitHubPullFileWire, GITHUB_DETAIL_LIST_MAX),
  /** Comments and reviews together, oldest first. */
  comments: boundedArray(GitHubCommentWire, GITHUB_DETAIL_LIST_MAX),
  /** The newest entries were kept and older ones left out. */
  commentsTruncated: z.boolean(),
})
export type GitHubPullDetailWire = z.infer<typeof GitHubPullDetailWire>

export const GitHubIssueSummaryWire = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  url: z.string(),
  state: z.enum(['open', 'completed', 'not-planned']),
  author: z.string().nullable(),
  assignees: boundedArray(z.string(), GITHUB_DETAIL_LIST_MAX),
  labels: boundedArray(GitHubLabelWire, GITHUB_DETAIL_LIST_MAX),
  updatedAt: z.string(),
})
export type GitHubIssueSummaryWire = z.infer<typeof GitHubIssueSummaryWire>

export const GitHubIssueDetailWire = GitHubIssueSummaryWire.extend({
  body: z.string(),
  truncated: z.boolean(),
  createdAt: z.string(),
  comments: boundedArray(GitHubCommentWire, GITHUB_DETAIL_LIST_MAX),
  commentsTruncated: z.boolean(),
})
export type GitHubIssueDetailWire = z.infer<typeof GitHubIssueDetailWire>

/** One branch of a checkout's repository, read from git alone (no GitHub needed). */
export const GitBranchWire = z.object({
  /** Short name: `main`, or `origin/main` when `remote`. */
  name: z.string(),
  remote: z.boolean(),
  /** Checked out in the folder that was asked about. */
  current: z.boolean(),
  sha: z.string(),
  subject: z.string(),
  author: z.string(),
  committedAt: z.string(),
  upstream: z.string().nullable(),
  /** The upstream branch was deleted. */
  upstreamGone: z.boolean(),
  /** Against the upstream; null without one. */
  ahead: z.number().int().nonnegative().nullable(),
  behind: z.number().int().nonnegative().nullable(),
  /** The worktree that has it checked out. */
  worktreePath: z.string().nullable(),
})
export type GitBranchWire = z.infer<typeof GitBranchWire>
