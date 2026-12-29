/**
 * THE DAEMON WATCHES THE PULL REQUESTS WITH AUTO-FIX OR A MONITOR ON (ADR 15 D2, D4, D6).
 *
 * The server names them in `pulls` of the machine setting `git-watched-refs`. This looks at each
 * with the machine's own `gh` and sets the `pullOutcome` report value once the checks of its newest
 * commit are over, or when it was merged or closed. A value is reported only when it changed; what
 * follows from it is the server's to decide. Nothing here writes to GitHub.
 *
 * GitHub gives a self-hosted machine no signal, so there is a timer: one `gh` call per pull request
 * a minute, and only while the list names one. A merged one never changes again and is not asked for.
 *
 * A check that never ends (a deployment that waits for approval) would hide the ones that failed,
 * so after {@link PULL_REST_LIMIT_MS} beside a failure the failure is reported without it.
 */
import { createLogger } from '@podium/logger'
import {
  GIT_WATCHED_REFS_SETTING_KEY,
  GitWatchedRefsSetting,
  type PullOutcomeReport,
  pullOutcomeKey,
  type WatchedPull,
} from '@podium/protocol/daemon'
import type { ReportValue } from '../db'
import { type PullOutcome, readFailedChecks, readPullOutcome } from '../github-read'
import type { DaemonSettings } from '../settings'

const log = createLogger('daemon:pull-watch')

export const PULL_WATCH_INTERVAL_MS = 60_000
export const PULL_REST_LIMIT_MS = 10 * 60_000

export interface PullWatchDeps {
  readonly settings: Pick<DaemonSettings, 'currentSetting'>
  readonly machineId: () => string
  readonly outcomes: Pick<ReportValue<PullOutcomeReport>, 'set' | 'retain'>
  readonly read?: typeof readPullOutcome
  readonly readFailed?: typeof readFailedChecks
  readonly intervalMs?: number
  readonly now?: () => number
}

export interface PullWatch {
  /** Look at every watched pull request now, and keep the timer going while there are any. */
  check(): Promise<void>
  close(): void
}

export function createPullWatch(deps: PullWatchDeps): PullWatch {
  const read = deps.read ?? readPullOutcome
  const readFailed = deps.readFailed ?? readFailedChecks
  const now = deps.now ?? Date.now
  const stop = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | undefined
  let again = false
  /** Per watch: what was last reported, so its logs are read once; and a failure that waits. */
  const seen = new Map<
    string,
    { reported?: string; merged?: boolean; waiting?: { commit: string; since: number } }
  >()

  const watched = (): WatchedPull[] => {
    const held = deps.settings.currentSetting(
      'machine',
      deps.machineId(),
      GIT_WATCHED_REFS_SETTING_KEY,
    )
    return held ? (GitWatchedRefsSetting.safeParse(held.value).data?.pulls ?? []) : []
  }

  /** What to report of a reading, or undefined while its checks still run. */
  const settled = (key: string, at: PullOutcome): PullOutcomeReport['outcome'] | undefined => {
    const memo = seen.get(key) ?? {}
    seen.set(key, memo)
    if (at.outcome === 'none') return undefined
    if (at.outcome !== 'running') {
      memo.waiting = undefined
      return at.outcome
    }
    if (at.failing.length === 0) {
      memo.waiting = undefined
      return undefined
    }
    if (memo.waiting?.commit !== at.commit) memo.waiting = { commit: at.commit, since: now() }
    return now() - memo.waiting.since >= PULL_REST_LIMIT_MS ? 'failing' : undefined
  }

  const look = async (pull: WatchedPull): Promise<void> => {
    const key = pullOutcomeKey(pull)
    if (seen.get(key)?.merged) return
    const ctx = { cwd: pull.repoPath, signal: stop.signal }
    const at = await read(pull.url, ctx)
    if (!at) return
    const outcome = settled(key, at)
    if (outcome === undefined) return
    // Reported beside a check that still runs: GitHub has no time at which that was so.
    const stands = at.outcome === 'running' ? { state: at.stands.state } : at.stands
    const mark = JSON.stringify([
      ...[outcome, at.commit, at.branch, at.failing.map((c) => c.url)],
      ...(outcome === 'ended' ? [stands] : []),
    ])
    if (seen.get(key)?.reported === mark) return
    deps.outcomes.set({
      issueId: pull.issueId,
      url: pull.url,
      since: pull.since,
      outcome,
      commit: at.commit.slice(0, 128),
      branch: at.branch.slice(0, 1024),
      fromFork: at.fromFork,
      stands,
      checks: outcome === 'failing' ? await readFailed(at.failing, ctx) : [],
    })
    const memo = seen.get(key)
    if (memo) {
      memo.reported = mark
      memo.merged = stands.state === 'merged'
    }
  }

  const pass = async (): Promise<number> => {
    const pulls = watched()
    const keys = new Set(pulls.map(pullOutcomeKey))
    deps.outcomes.retain(keys)
    for (const key of seen.keys()) if (!keys.has(key)) seen.delete(key)
    for (const pull of pulls) {
      if (stop.signal.aborted) break
      try {
        await look(pull)
      } catch (err) {
        if (!stop.signal.aborted) log.warn('could not read a watched pull request', { err })
      }
    }
    return pulls.length
  }

  const check = async (): Promise<void> => {
    if (stop.signal.aborted) return
    if (running) {
      again = true
      return await running
    }
    clearTimeout(timer)
    running = (async () => {
      let count = 0
      do {
        again = false
        count = await pass()
      } while (again && !stop.signal.aborted)
      if (count === 0 || stop.signal.aborted) return
      timer = setTimeout(() => void check(), deps.intervalMs ?? PULL_WATCH_INTERVAL_MS)
      timer.unref?.()
    })()
      .catch((err: unknown) => log.warn('watching the pull requests failed', { err }))
      .finally(() => {
        running = undefined
      })
    return await running
  }

  return {
    check,
    close() {
      stop.abort()
      clearTimeout(timer)
    },
  }
}
