/**
 * THE APPS PODIUM STARTED WITH A PROJECT'S `run` COMMAND (live previews, POD-16): one per
 * checkout, in this daemon's memory. Nothing starts unless `resolveProjectCommands` says, just
 * before, that the person who asks approved exactly what is in the checkout now.
 *
 * An app ends with its whole process tree: when a person stops it, before its worktree is removed,
 * and when the daemon closes. A daemon that was killed could not end it, so what runs is written
 * down with its process's start time, and the next daemon ends exactly that process, never a
 * later one with the same number. Either way the person is told that Podium restarted.
 */
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { createLogger } from '@podium/logger'
import { normalizeRepoPath } from '@podium/model'
import {
  PROJECT_APP_OUTPUT_CHARS,
  type PreviewRunAnswer,
  type PreviewRunRequest,
  type ProjectApp,
} from '@podium/protocol'
import type { ProcessHint } from '../preview-ports/attribute'
import { copiedSecrets, withoutSecrets } from './copy'
import { linesHere, resolveProjectCommands } from './definition'
import { endGroup, plainOutput, runLines } from './run-lines'

/** What is kept of an app's output; far less of it is shown. */
const KEEP_CHARS = 64 * 1024

const log = createLogger('daemon:running-apps')

/** What the next daemon needs to end an app: its process, and when that process started. */
interface Left {
  readonly root: string
  readonly pid: number
  readonly started: string
}

const isLeft = (value: unknown): value is Left => {
  const { root, pid, started } = (value ?? {}) as Partial<Left>
  // Signals to 0 and 1 reach far more than one app.
  return (
    typeof root === 'string' &&
    typeof started === 'string' &&
    Number.isInteger(pid) &&
    Number(pid) > 1
  )
}

/** When a process started, in a form no later process with its number has. */
async function startOf(pid: number): Promise<string | undefined> {
  try {
    if (process.platform === 'linux') {
      const [boot, stat] = await Promise.all([
        readFile('/proc/sys/kernel/random/boot_id', 'utf8'),
        readFile(`/proc/${pid}/stat`, 'utf8'),
      ])
      // The name, in brackets, may hold spaces; the start is field 22, the 20th after it.
      const ticks = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]
      return ticks && `${boot.trim()} ${ticks}`
    }
    const { stdout } = await promisify(execFile)('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
      env: { LC_ALL: 'C', TZ: 'UTC' },
    })
    return stdout.trim() || undefined
  } catch {
    return undefined
  }
}

interface RunningApp {
  readonly stop: AbortController
  over: Promise<void>
  pid?: number
  output: string
  /** Values of the copied files, never shown. Until they are read nothing is. */
  secrets?: readonly string[]
  ended?: { readonly exitCode?: number; readonly restarted?: true }
  left?: Left
}

export class RunningApps {
  private readonly apps = new Map<string, RunningApp>()
  private closed = false
  private readonly recovered: Promise<void>

  constructor(
    private readonly deps: {
      env(folders: { repoPath: string; worktreePath: string }): Promise<NodeJS.ProcessEnv>
      /** Where the running apps are written down, in this daemon's state folder. */
      readonly file: string
    },
  ) {
    this.recovered = this.recover().catch((error: unknown) => {
      log.warn('the apps of an earlier daemon could not be read', { err: error })
    })
  }

  /** End what an earlier daemon left running, and keep that it ended for the person. */
  private async recover(): Promise<void> {
    if (!existsSync(this.deps.file)) return
    const read: unknown = JSON.parse(readFileSync(this.deps.file, 'utf8'))
    const all = Array.isArray(read) ? read.filter(isLeft) : []
    await Promise.all(
      all.map(async (left) => {
        if ((await startOf(left.pid)) === left.started) await endGroup(left.pid)
        if (!existsSync(left.root)) return
        this.apps.set(normalizeRepoPath(left.root), {
          stop: new AbortController(),
          over: Promise.resolve(),
          output: '',
          ended: { restarted: true },
          left,
        })
      }),
    )
    this.save()
  }

  /** Once this daemon closes the file stays as it is: the next one reads what ran. */
  private save(): void {
    if (this.closed) return
    const left = [...this.apps.values()].flatMap((app) => app.left ?? [])
    try {
      writeFileSync(`${this.deps.file}.new`, JSON.stringify(left), { mode: 0o600 })
      renameSync(`${this.deps.file}.new`, this.deps.file)
    } catch (error) {
      log.warn('the running apps could not be written down', { err: error })
    }
  }

  async act(request: PreviewRunRequest): Promise<PreviewRunAnswer> {
    const { root, mainCheckout, action, grant } = request
    // Previews do not work on Windows yet, so neither would the app's list or its end.
    if (process.platform === 'win32') return { state: 'none' }
    await this.recovered
    if (action === 'stop') {
      await this.stop(root)
      return { state: 'ready' }
    }
    const env =
      action === 'start'
        ? await this.deps.env({ repoPath: mainCheckout, worktreePath: root })
        : undefined
    const resolved = await resolveProjectCommands({ worktreePath: root, grant })
    if (resolved.state === 'none') return { state: 'none' }
    if (resolved.state === 'invalid') return { state: 'invalid', error: resolved.error }
    const lines = linesHere(resolved.review.commands.run)
    if (lines.length === 0) return { state: 'none' }
    if (resolved.state === 'needs-approval') return resolved
    // Nothing waits between the approval and the start.
    if (env && !this.running(root) && !this.closed)
      this.start(root, lines, resolved.commands.copy, env)
    return { state: 'ready' }
  }

  private start(
    root: string,
    lines: readonly string[],
    copies: readonly string[],
    env: NodeJS.ProcessEnv,
  ): void {
    const app: RunningApp = { stop: new AbortController(), over: Promise.resolve(), output: '' }
    const key = normalizeRepoPath(root)
    this.apps.set(key, app)
    app.over = runLines({
      lines,
      cwd: root,
      env,
      signal: app.stop.signal,
      onStart: (pid) => {
        app.pid = pid
        void startOf(pid).then((started) => {
          if (started === undefined || app.pid !== pid) return
          app.left = { root, pid, started }
          this.save()
        })
      },
      onOutput: (text) => {
        app.output += text
        if (app.output.length <= KEEP_CHARS * 2) return
        // On a whole line, so no half of a hidden value is left at its start.
        const from = app.output.indexOf('\n', app.output.length - KEEP_CHARS)
        app.output = from < 0 ? '' : app.output.slice(from + 1)
      },
    })
      .catch((error: unknown) => {
        app.output += `${error instanceof Error ? error.message : String(error)}\n`
        return { state: 'failed' as const, exitCode: undefined }
      })
      .then((end) => {
        app.pid = undefined
        if (!this.closed) app.left = undefined
        if (end.state === 'cancelled') {
          if (this.apps.get(key) === app) this.apps.delete(key)
        } else if (end.state === 'done') app.ended = { exitCode: 0 }
        else {
          const exitCode = end.state === 'failed' ? end.exitCode : undefined
          app.ended = exitCode === undefined ? {} : { exitCode }
        }
        this.save()
      })
    void copiedSecrets(
      root,
      copies.map((path) => ({ path, state: 'kept' as const })),
    ).then(
      (secrets) => {
        app.secrets = secrets
      },
      () => {},
    )
  }

  running(root: string): boolean {
    const app = this.apps.get(normalizeRepoPath(root))
    return app !== undefined && app.ended === undefined
  }

  /** Resolves once its processes are gone. */
  async stop(root: string): Promise<void> {
    const key = normalizeRepoPath(root)
    const app = this.apps.get(key)
    if (!app) return
    app.stop.abort()
    await app.over
    if (this.apps.get(key) === app) this.apps.delete(key)
    this.save()
  }

  async close(): Promise<void> {
    this.closed = true
    await this.recovered
    await Promise.all([...this.apps.keys()].map((root) => this.stop(root)))
  }

  /** For the port finder: the processes of one checkout's app, or of every app. */
  hints(root?: string): ProcessHint[] {
    const apps =
      root === undefined ? [...this.apps.values()] : [this.apps.get(normalizeRepoPath(root))]
    return apps.flatMap((app) => (app?.pid === undefined ? [] : [{ labels: [], pid: app.pid }]))
  }

  /** For the people who look at the checkout's apps. */
  state(root: string): ProjectApp | undefined {
    const app = this.apps.get(normalizeRepoPath(root))
    if (!app) return undefined
    const shown = app.secrets
      ? withoutSecrets(plainOutput(app.output), app.secrets)
      : app.output && 'Its output cannot be shown.'
    return {
      state: app.ended ? 'ended' : 'running',
      ...(app.ended?.restarted ? { restarted: true } : {}),
      ...(app.ended?.exitCode === undefined ? {} : { exitCode: app.ended.exitCode }),
      output: shown.slice(-PROJECT_APP_OUTPUT_CHARS),
    }
  }
}
