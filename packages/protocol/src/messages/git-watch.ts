/**
 * GIT WATCHING ON THE DAEMON (POD-7677; ADR 15 D2, D5, D6).
 *
 * Three pieces travel between server and daemon:
 *
 * - The SETTING `git-watched-refs` (machine scope): the (repository, ref) pairs this machine
 *   watches, the parent branches and landing bases of the issues placed on it. The daemon looks at
 *   each with its local git on its own timer.
 * - The REPORT `gitRefTip` (a value kind about the reporting machine; key repository and ref):
 *   the tip of one watched ref, reported when it differs from the one last reported and once for a
 *   ref seen for the first time. The server stores it and refreshes the issues that watch the ref
 *   when a known tip moved.
 * - The REPORT `pullOutcome`: a pull request with auto-fix on or a monitor on it (`pulls` of the same
 *   setting) whose checks are over, or that ended.
 * - The MACHINE QUERY `git.state`: the whole input of the git
 *   state probe goes down, the whole `IssueGitState` comes back. One request per probe instead of
 *   one per git step.
 */
import { boundedArray } from '@podium/model'
import { z } from 'zod'

export * from './git-probe'

/** The setting key: the refs this machine watches. */
export const GIT_WATCHED_REFS_SETTING_KEY = 'git-watched-refs' as const

const RepoPath = z.string().min(1).max(4096)
const RefName = z.string().min(1).max(1024)

/** One watched ref of one repository on the machine. */
export const GitWatchedRef = z.object({
  repoPath: RepoPath,
  ref: RefName,
})
export type GitWatchedRef = z.infer<typeof GitWatchedRef>

/** One pull request with auto-fix on, or that a monitor asks about. */
export const WatchedPull = z.object({
  issueId: z.string().min(1).max(256),
  /** The checkout `gh` runs in. */
  repoPath: RepoPath,
  url: z.string().min(1).max(4096),
  /**
   * The switch-on it belongs to: turning auto-fix off and on again is a new watch. With monitors
   * only: when the first of them began to ask.
   */
  since: z.string().min(1).max(64),
})
export type WatchedPull = z.infer<typeof WatchedPull>

/** The whole value of the `git-watched-refs` setting. */
export const GitWatchedRefsSetting = z.object({
  refs: z.array(GitWatchedRef),
  /** Absent from an older server, dropped by an older daemon: nothing is watched then. */
  pulls: z.array(WatchedPull).default([]),
})
export type GitWatchedRefsSetting = z.infer<typeof GitWatchedRefsSetting>

/** The body of a `gitRefTip` report: one watched ref's tip on the reporting machine. */
export const GitRefTipReport = z.object({
  repoPath: RepoPath,
  ref: RefName,
  /** The commit the ref points at (`rev-parse --verify <ref>^{commit}`). */
  tip: z.string().min(1).max(128),
})
export type GitRefTipReport = z.infer<typeof GitRefTipReport>

/** The key a `gitRefTip` value waits under on the daemon: one per (repository, ref). */
export const gitRefTipKey = (ref: { repoPath: string; ref: string }): string =>
  JSON.stringify([ref.repoPath, ref.ref])

/** The largest `pullOutcome` body. */
export const PULL_OUTCOME_REPORT_MAX_BYTES = 48 * 1024

/**
 * The body of a `pullOutcome` report: where a watched pull request came to rest. `failing` and
 * `passing` are said once the checks of its newest commit are over; while they run nothing is.
 */
export const PullOutcomeReport = z.object({
  issueId: z.string().min(1).max(256),
  url: z.string().min(1).max(4096),
  since: z.string().min(1).max(64),
  outcome: z.enum(['passing', 'failing', 'ended']),
  /** The newest commit of the pull request. */
  commit: z.string().max(128),
  branch: z.string().max(1024),
  fromFork: z.boolean(),
  /**
   * What GitHub says of the pull request itself, and since when `outcome` is so, when that is
   * known. Absent from an older daemon, which cannot tell merged from closed; dropped by an older
   * server.
   */
  stands: z
    .object({
      state: z.enum(['open', 'merged', 'closed']),
      at: z.string().max(64).optional(),
    })
    .optional(),
  /** The checks that failed; empty unless `outcome` is `failing`. */
  checks: boundedArray(
    z.object({
      name: z.string().max(512),
      url: z.string().max(2048).nullable(),
      log: z
        .string()
        .max(8 * 1024)
        .nullable(),
    }),
    50,
  ),
})
export type PullOutcomeReport = z.infer<typeof PullOutcomeReport>

/** The key a `pullOutcome` value waits under on the daemon: one per switch-on. */
export const pullOutcomeKey = (pull: { issueId: string; url: string; since: string }): string =>
  JSON.stringify([pull.issueId, pull.url, pull.since])
