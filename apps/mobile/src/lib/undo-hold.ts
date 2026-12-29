/**
 * THE UNDO HOLD: an answer or a merge waits about six seconds, with Undo, before it is sent.
 *
 * THE RULE (agreed on POD-170, tested in `undo-hold.test.ts`)
 *  1. The choice is written to the phone first, under a permanent id. Undo removes it, and then
 *     nothing has left the phone.
 *  2. After the hold it is sent. Undo is gone from the moment the first attempt starts, so the
 *     button never lies, also not after an attempt whose reply was lost.
 *  3. The app goes to the background: every hold ends and is sent at once. iOS stops timers there.
 *  4. The app is killed: what was held is sent the next time the app opens on that account.
 *     Replacing the data layer while the app runs (a slow server answers) is not that: the same
 *     hold goes on with the time that was left, and a merge on its way is waited for.
 *  5. Offline when the hold ends: it stays saved and Undo keeps working until it can go.
 *  6. Every attempt carries the same id, so the server recognises a repeat and does it once.
 *  7. Before the first attempt, always: is the same question with the same options still open? If
 *     it is not, nothing is sent and the person is told. "Not known yet" may go when the hold just
 *     ended in front of the person; what goes late (4 and 5) waits until it is known.
 *     After a lost reply the question may be closed by this very answer. A kind the server checks
 *     itself is repeated; any other is not repeated by itself: the person is asked.
 *  8. What cannot be taken back (a merge, closing with agents running, a delete) never goes late
 *     by itself, and is never repeated by itself: it is kept, and the person is asked again.
 *  9. A refusal is kept with its reason until the person tries again or discards it.
 * 10. One entry per subject. A new choice replaces one that has not been attempted; after that it
 *     is turned away.
 * 11. An entry belongs to one member on one server. Signing out sends or drops it, never keeps it.
 *
 * This file is plain logic: no React, no phone APIs. `client/undo-hold.tsx` connects it.
 */

export const UNDO_HOLD_MS = 6_000
/** With VoiceOver on: time to hear the bar, find Undo and press it. */
export const UNDO_HOLD_SCREEN_READER_MS = 20_000
/** What is left of a hold, at least, after the data layer was replaced under it. */
const HANDOVER_MIN_MS = 2_000
/** How long "Sent" stays after an answer that went late. */
const SENT_NOTICE_MS = 5_000
/** Between attempts while the server cannot be reached although the phone is online. */
const RETRY_MS = [5_000, 15_000, 30_000, 60_000] as const

export type HeldState =
  /** Inside the hold. */
  | 'held'
  /** The hold is over but it cannot go yet: offline, or not known yet whether it still applies. */
  | 'waiting'
  /** It cannot be taken back and its moment has passed: only the person can send it now. */
  | 'confirm'
  | 'sending'
  /** It went late, and the person is being told. Not saved. */
  | 'sent'
  /** Not done, and it will not be tried again by itself. `reason` says why. */
  | 'refused'

export interface HeldSend<P = unknown> {
  /** The member and server it belongs to. */
  readonly owner: string
  /** Permanent. Also the id the server recognises a repeat by. */
  readonly id: string
  readonly kind: string
  /** What it decides, such as a question's id: at most one entry for each. */
  readonly subject: string
  readonly payload: P
  /** What the person chose, for the undo bar: "Answer: Keep the edit". */
  readonly message: string
  readonly sendAt: number
  readonly holdMs: number
  /** It cannot be taken back once done: rule 8. */
  readonly final: boolean
  readonly state: HeldState
  /** An attempt has started, so the server may have it: no Undo from here on. */
  readonly attempted: boolean
  /** The hold did not end while the person was looking: check that it still applies. */
  readonly late: boolean
  readonly reason?: string
}

/** Throw this from `send` when the server said no. Any other error counts as "not reached". */
export class HoldRefused extends Error {
  override readonly name = 'HoldRefused'
}

export interface HoldKind<P> {
  /** True for what cannot be taken back once done: a merge, a close, a delete. See rule 8. */
  readonly final: boolean
  /**
   * Sends it. `id` must reach the server as the write's own id, so that a repeat is recognised.
   * Resolves once the server has it.
   */
  send(payload: P, id: string): Promise<void>
  /**
   * Is the same question, with the same options, still open? Asked before every first attempt.
   * `undefined`: not known yet (the data is still loading); `recheck()` asks again.
   */
  stillOpen(payload: P): boolean | undefined
  /** What to say when it is not. */
  closedReason?: string
  /** The server refuses it when the question is no longer open, so a repeat is always safe. */
  readonly serverChecks?: boolean
}

/**
 * Hands a hold over to the next one of the same member while the app runs. One slot, taken by the
 * very next hold: after a visit to another server, what was held counts as late again.
 */
export interface HoldHandover {
  left: { readonly owner: string; readonly entries: readonly HeldSend[] } | null
  /** Attempts by id, until a hold has dealt with how they ended. */
  readonly attempts: Map<string, Promise<void>>
}
export const holdHandover = (): HoldHandover => ({ left: null, attempts: new Map() })

export interface UndoHoldPorts {
  /** Names the member and server. Saved entries of anyone else are dropped, never sent. */
  readonly owner: string
  /** Device storage of the signed-in person on this server. */
  read(): string | null
  write(value: string | null): void
  /** Resolves when the last write is really on disk. */
  flush?(): void | Promise<void>
  newId(): string
  now?(): number
  schedule?(run: () => void, ms: number): () => void
  online?: boolean
  /** Shared by the holds of one app run. Without it every new hold starts from storage. */
  handover?: HoldHandover
  /** Read at the start of each hold. */
  holdMs?(): number
}

const defaultSchedule = (run: () => void, ms: number) => {
  const timer = setTimeout(run, ms)
  return () => clearTimeout(timer)
}

export class UndoHold {
  private entries: readonly HeldSend[]
  private readonly kinds = new Map<string, HoldKind<unknown>>()
  private readonly listeners = new Set<() => void>()
  private readonly now: () => number
  private readonly schedule: (run: () => void, ms: number) => () => void
  private readonly retries = new Map<string, number>()
  private readonly retryAt = new Map<string, number>()
  private cancelTimer: (() => void) | null = null
  private online: boolean
  private disposed = false
  private readonly handover: HoldHandover

  constructor(private readonly ports: UndoHoldPorts) {
    this.now = ports.now ?? Date.now
    this.schedule = ports.schedule ?? defaultSchedule
    this.online = ports.online ?? true
    this.handover = ports.handover ?? holdHandover()
    const left = this.handover.left
    this.handover.left = null
    this.entries =
      left?.owner === ports.owner
        ? left.entries.map((entry) => this.goOn(entry))
        : // Whatever was on its way when the app ended: due now, checked first, under the same id.
          parseEntries(ports.read())
            .filter((entry) => entry.owner === ports.owner)
            .map((entry) => (entry.state === 'refused' ? entry : afterRestart(entry)))
    for (const entry of this.entries)
      if (entry.state === 'sending') void this.settle(entry, this.handover.attempts.get(entry.id))
    this.pump()
  }

  /** The same app run: a hold keeps the time it had left. */
  private goOn(entry: HeldSend): HeldSend {
    // The bar was away while the screens were replaced, and the connection is still being made.
    if (entry.state === 'held')
      return { ...entry, sendAt: Math.max(entry.sendAt, this.now() + HANDOVER_MIN_MS) }
    if (entry.state !== 'sending') return entry
    // An answer waits for its record in the data that has just been replaced, so it is asked for
    // again under its id. What cannot be taken back is never repeated: its first attempt counts.
    return entry.final && this.handover.attempts.has(entry.id) ? entry : afterRestart(entry)
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** The same array until something changes. */
  readonly getSnapshot = (): readonly HeldSend[] => this.entries

  /** Says how entries of `kind` are sent. Entries from an earlier run go out once it is known. */
  register<P>(kind: string, handler: HoldKind<P>): () => void {
    this.kinds.set(kind, handler as HoldKind<unknown>)
    this.pump()
    return () => {
      if (this.kinds.get(kind) === handler) this.kinds.delete(kind)
    }
  }

  /**
   * Start a hold. False when this subject was already decided and that is on its way; the caller
   * should not show the new choice as taken. Throws for a kind nobody registered.
   */
  hold<P>(input: { kind: string; subject: string; payload: P; message: string }): boolean {
    const kind = this.kinds.get(input.kind)
    if (kind === undefined) throw new Error(`undo hold: no such kind: ${input.kind}`)
    const holdMs = this.ports.holdMs?.() ?? UNDO_HOLD_MS
    const earlier = this.entries.find((entry) => entry.subject === input.subject)
    if (earlier?.attempted && earlier.state !== 'refused') return false
    const entry: HeldSend<P> = {
      ...input,
      owner: this.ports.owner,
      id: this.ports.newId(),
      sendAt: this.now() + holdMs,
      holdMs,
      final: kind.final,
      state: 'held',
      attempted: false,
      late: false,
    }
    this.commit([...this.entries.filter((other) => other !== earlier), entry])
    this.pump()
    return true
  }

  canUndo(id: string): boolean {
    const entry = this.find(id)
    return (
      entry !== undefined &&
      !entry.attempted &&
      (entry.state === 'held' || entry.state === 'waiting')
    )
  }

  /** True when it was taken back. False when it had already gone. */
  undo(id: string): boolean {
    if (!this.canUndo(id)) return false
    this.remove(id)
    return true
  }

  /** Drop an entry that waits for the person: refused, or to be confirmed. */
  discard(id: string): void {
    const state = this.find(id)?.state
    if (state === 'refused' || state === 'confirm') this.remove(id)
  }

  /**
   * The person says yes again to something that cannot be taken back. It keeps its id: if an
   * earlier attempt did arrive, the server answers with that one and does nothing more.
   * False when it cannot go now (offline, or its data is still loading).
   */
  confirm(id: string): boolean {
    const entry = this.find(id)
    const kind = entry && this.kinds.get(entry.kind)
    if (entry?.state !== 'confirm' || kind === undefined || !this.online) return false
    // Attempted: the person has read that it may not have arrived, and the id prevents a second.
    const applies = entry.attempted || this.applies(entry)
    if (applies === undefined) return false
    if (applies) this.go(entry, kind)
    else this.close(entry, kind)
    this.pump()
    return true
  }

  /**
   * Try a refused entry again. The server's "no" is recorded under the old id, so this is a new
   * send; it is only offered after a refusal, when nothing was done.
   */
  retry(id: string): void {
    const entry = this.find(id)
    if (entry?.state !== 'refused') return
    const { reason: _reason, ...rest } = entry
    const fresh: HeldSend = {
      ...rest,
      id: this.ports.newId(),
      state: entry.final ? 'confirm' : 'waiting',
      attempted: false,
      late: true,
    }
    this.replace(id, fresh)
    // Pressing Try again is the confirmation. Offline, the question stays up instead.
    if (entry.final) this.confirm(fresh.id)
    else this.pump()
  }

  /** The app is leaving the screen: end every hold now, while iOS still lets it run. */
  leaving(): void {
    const now = this.now()
    if (this.entries.some((entry) => entry.state === 'held'))
      this.commit(
        this.entries.map((entry) => (entry.state === 'held' ? { ...entry, sendAt: now } : entry)),
      )
    this.pump()
  }

  /** What signing out now would have to send or drop. */
  unsent(): readonly HeldSend[] {
    return this.entries.filter((entry) => entry.state !== 'sent' && entry.state !== 'refused')
  }

  /**
   * Before signing out, with the person's "send": ends the holds and waits for what is on its
   * way. True when nothing is left; false when something could not go, and signing out must not
   * continue without asking.
   */
  async sendAll(timeoutMs = 10_000): Promise<boolean> {
    this.leaving()
    const busy = () => this.entries.some((entry) => entry.state === 'sending')
    if (busy())
      await new Promise<void>((resolve) => {
        const done = () => {
          cancel()
          stop()
          resolve()
        }
        const cancel = defaultSchedule(done, timeoutMs)
        const stop = this.subscribe(() => {
          if (!busy()) done()
        })
      })
    return this.unsent().length === 0
  }

  /** Before signing out, with the person's "discard". Nothing of this member stays. */
  discardAll(): void {
    this.retries.clear()
    this.retryAt.clear()
    this.commit([])
    this.pump()
  }

  setOnline(online: boolean): void {
    if (this.online === online) return
    this.online = online
    if (online) this.retryAt.clear()
    this.pump()
  }

  /** Data that `stillOpen` reads has changed. */
  recheck(): void {
    if (this.entries.some((entry) => entry.state === 'waiting')) this.pump()
  }

  /**
   * Stops timers and writes nothing from here on. What is held stays saved, and goes on in the
   * next hold of this member, or goes out when this account opens again.
   */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.handover.left = { owner: this.ports.owner, entries: this.entries }
    this.cancelTimer?.()
    this.cancelTimer = null
    this.listeners.clear()
  }

  private find(id: string): HeldSend | undefined {
    return this.entries.find((entry) => entry.id === id)
  }

  private commit(next: readonly HeldSend[]): void {
    this.entries = next
    const saved = next.filter((entry) => entry.state !== 'sent')
    this.ports.write(saved.length === 0 ? null : JSON.stringify(saved))
    for (const listener of [...this.listeners]) listener()
  }

  private replace(id: string, next: HeldSend): void {
    this.commit(this.entries.map((entry) => (entry.id === id ? next : entry)))
  }

  private remove(id: string): void {
    this.retries.delete(id)
    this.retryAt.delete(id)
    this.commit(this.entries.filter((entry) => entry.id !== id))
  }

  /** Start whatever is due and set one timer for the next thing that will be. */
  private pump(): void {
    if (this.disposed) return
    this.cancelTimer?.()
    this.cancelTimer = null
    const now = this.now()
    for (const entry of this.entries) if (this.dueAt(entry, now) <= now) this.start(entry)
    let next = Number.POSITIVE_INFINITY
    for (const entry of this.entries) next = Math.min(next, this.dueAt(entry, now))
    if (Number.isFinite(next))
      this.cancelTimer = this.schedule(() => this.pump(), Math.max(0, next - now))
  }

  private dueAt(entry: HeldSend, now: number): number {
    if (entry.state === 'held') {
      if (!this.kinds.has(entry.kind)) return Number.POSITIVE_INFINITY
      // The clock was set back: never hold longer than the person was promised.
      return entry.sendAt - now > entry.holdMs ? now : entry.sendAt
    }
    if (entry.state === 'sent') return entry.sendAt
    if (entry.state !== 'waiting' || !this.online || !this.kinds.has(entry.kind))
      return Number.POSITIVE_INFINITY
    if (this.applies(entry) === undefined) return Number.POSITIVE_INFINITY
    return this.retryAt.get(entry.id) ?? now
  }

  /** Rule 7. */
  private applies(entry: HeldSend): boolean | undefined {
    const kind = this.kinds.get(entry.kind)
    if (entry.attempted && kind?.serverChecks) return true
    return kind?.stillOpen(entry.payload)
  }

  private start(entry: HeldSend): void {
    if (entry.state === 'sent') {
      this.remove(entry.id)
      return
    }
    const kind = this.kinds.get(entry.kind)
    if (!this.online || kind === undefined) {
      if (entry.state === 'held')
        this.replace(entry.id, {
          ...entry,
          state: entry.final ? 'confirm' : 'waiting',
          late: true,
        })
      return
    }
    if (this.applies(entry) !== false) this.go(entry, kind)
    else if (entry.attempted) this.replace(entry.id, { ...entry, state: 'confirm' })
    else this.close(entry, kind)
  }

  /** The question was settled or changed before this could go: nothing is sent. */
  private close(entry: HeldSend, kind: HoldKind<unknown>): void {
    this.replace(entry.id, {
      ...entry,
      state: 'refused',
      reason: kind.closedReason ?? 'the question has changed or was already answered',
    })
  }

  private go(entry: HeldSend, kind: HoldKind<unknown>): void {
    const sending: HeldSend = { ...entry, state: 'sending', attempted: true }
    this.replace(entry.id, sending)
    void this.attempt(sending, kind)
  }

  private attempt(entry: HeldSend, kind: HoldKind<unknown>): Promise<void> {
    const sent = (async () => {
      // On disk as attempted before it leaves: a kill from here on repeats it under the same id.
      // A phone that cannot save still sends; only the repeat after a kill is lost then.
      await Promise.resolve(this.ports.flush?.()).catch(() => {})
      await kind.send(entry.payload, entry.id)
    })()
    this.handover.attempts.set(entry.id, sent)
    return this.settle(entry, sent)
  }

  /** Deals with how an attempt ended, unless another hold has taken over: then that one does. */
  private async settle(entry: HeldSend, sent: Promise<void> | undefined): Promise<void> {
    try {
      await sent
      if (this.disposed) return
      this.handover.attempts.delete(entry.id)
      if (!this.find(entry.id)) return
      if (entry.late)
        this.replace(entry.id, { ...entry, state: 'sent', sendAt: this.now() + SENT_NOTICE_MS })
      else this.remove(entry.id)
    } catch (error) {
      if (this.disposed) return
      this.handover.attempts.delete(entry.id)
      if (!this.find(entry.id)) return
      if (error instanceof HoldRefused) {
        this.replace(entry.id, { ...entry, state: 'refused', reason: error.message })
        return
      }
      if (entry.final) {
        this.replace(entry.id, { ...entry, state: 'confirm', late: true })
        return
      }
      const tries = this.retries.get(entry.id) ?? 0
      this.retries.set(entry.id, tries + 1)
      this.retryAt.set(
        entry.id,
        this.now() + (RETRY_MS[Math.min(tries, RETRY_MS.length - 1)] ?? RETRY_MS[0]),
      )
      this.replace(entry.id, { ...entry, state: 'waiting', late: true })
    } finally {
      this.pump()
    }
  }
}

/** Not known how it ended, or its moment has passed. */
const afterRestart = (entry: HeldSend): HeldSend => ({
  ...entry,
  state: entry.final ? 'confirm' : 'waiting',
  late: true,
})

/** Reads what an earlier run saved. Anything unreadable is dropped entry by entry. */
export function parseEntries(raw: string | null): HeldSend[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isHeldSend) : []
  } catch {
    return []
  }
}

function isHeldSend(value: unknown): value is HeldSend {
  if (value === null || typeof value !== 'object') return false
  const entry = value as Record<string, unknown>
  return (
    ['id', 'owner', 'kind', 'subject', 'message', 'state'].every(
      (key) => typeof entry[key] === 'string',
    ) &&
    typeof entry.sendAt === 'number' &&
    typeof entry.holdMs === 'number' &&
    typeof entry.final === 'boolean' &&
    typeof entry.attempted === 'boolean'
  )
}

/** The bar's words and buttons for one entry. */
export function undoBarFor(entry: HeldSend): {
  message: string
  action: 'undo' | 'confirm' | 'recover' | null
} {
  switch (entry.state) {
    case 'held':
      return { message: entry.message, action: 'undo' }
    case 'waiting':
      return entry.attempted
        ? { message: `${entry.message}. Still sending…`, action: null }
        : {
            message: `${entry.message}. Saved, sends when you’re back online`,
            action: 'undo',
          }
    case 'confirm':
      return entry.attempted
        ? { message: `${entry.message}: this may not have arrived. Do it now?`, action: 'confirm' }
        : { message: `${entry.message}: not sent yet. Do it now?`, action: 'confirm' }
    case 'sent':
      return { message: `${entry.message}. Sent`, action: null }
    case 'sending':
      return { message: `${entry.message}. Sending…`, action: null }
    case 'refused':
      return {
        message: `${entry.message}. Not sent: ${entry.reason ?? 'the server refused it'}`,
        action: 'recover',
      }
  }
}
