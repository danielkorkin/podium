import { join } from 'node:path'
import {
  type HarnessContext,
  type LocalModelScope,
  type LocalProviders,
  readLocalProviders,
  withLocalProviders,
} from '@podium/harness'
import { createLogger } from '@podium/logger'

const log = createLogger('daemon:local-models')

/** How soon a model server that was started, or a model it was given, shows in the picker. */
export const LOCAL_MODELS_INTERVAL_MS = 30_000

export interface LocalModelsDeps {
  /** Whose settings are read, or undefined while no installed harness takes local models. */
  readonly scope: () => Promise<LocalModelScope | undefined>
  /** The daemon's private folder for the keys OpenCode reads by file. */
  readonly settingsDir: string
  /** The list changed after it was first read: the machine's model report is out of date. */
  readonly changed: () => void
  readonly read?: typeof readLocalProviders
}

/**
 * The model servers of this machine (Ollama, oMLX, LM Studio, and the person's own local
 * providers), as last seen (POD-273). They are asked again on a timer: they start, stop and get
 * models without telling anyone. {@link apply} puts what is known into a session's context.
 */
export class LocalModels {
  private providers: LocalProviders = {}
  private seen: string | undefined
  private pending: Promise<void> | undefined
  private timer: ReturnType<typeof setInterval> | undefined
  private closed = false

  constructor(private readonly deps: LocalModelsDeps) {}

  start(): void {
    this.timer = setInterval(() => void this.refresh(), LOCAL_MODELS_INTERVAL_MS)
    this.timer.unref?.()
    void this.refresh()
  }

  /** Ask the servers now. It never fails: what cannot be read stays as it was. */
  refresh(): Promise<void> {
    this.pending ??= this.look().finally(() => {
      this.pending = undefined
    })
    return this.pending
  }

  apply(context: HarnessContext): HarnessContext {
    return withLocalProviders(
      context,
      this.providers,
      join(this.deps.settingsDir, 'local-model-keys'),
    )
  }

  close(): void {
    this.closed = true
    clearInterval(this.timer)
  }

  private async look(): Promise<void> {
    try {
      const scope = await this.deps.scope()
      if (!scope || this.closed) return
      const providers = await (this.deps.read ?? readLocalProviders)(scope, this.providers)
      if (this.closed) return
      this.providers = providers
      const now = JSON.stringify(providers)
      const first = this.seen === undefined
      if (now === this.seen) return
      this.seen = now
      if (!first) this.deps.changed()
    } catch (err) {
      log.warn('could not read the local model servers', { err })
    }
  }
}
