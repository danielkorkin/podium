import { type IdbDatabaseLike, type IdbTransactionLike, requestAsPromise } from './idb'

/**
 * A FROZEN PAGE MUST NOT HOLD A LOCK (POD-36).
 *
 * WebKit keeps the page you navigate away from in its back/forward cache with
 * its IndexedDB transactions still open. Nothing in a frozen page runs, so an
 * open transaction never ends, and every later page waits for its stores for
 * good. Closing the connection does not help; ending the transaction does.
 *
 * So on the way into that cache every open transaction is aborted, new ones
 * wait, and if the page is restored the work that was cut short runs again. A
 * transaction whose `commit()` was already called is left alone: it finishes
 * without the page.
 */
export interface PageFreezeSource {
  subscribe(listener: { freeze(): void; restore(): void }): () => void
}

type PageEventTarget = {
  addEventListener(type: string, listener: (event: { persisted?: boolean }) => void): void
  removeEventListener(type: string, listener: (event: { persisted?: boolean }) => void): void
}

/** The page's own freeze and restore. A pagehide that is not `persisted` ends the page instead. */
export function pageFreezeSource(target: PageEventTarget): PageFreezeSource {
  return {
    subscribe({ freeze, restore }) {
      const hide = (event: { persisted?: boolean }) => {
        if (event.persisted) freeze()
      }
      const show = (event: { persisted?: boolean }) => {
        if (event.persisted) restore()
      }
      target.addEventListener('pagehide', hide)
      target.addEventListener('pageshow', show)
      return () => {
        target.removeEventListener('pagehide', hide)
        target.removeEventListener('pageshow', show)
      }
    },
  }
}

type GuardedTransaction = {
  abort?(): void
  addEventListener?(type: 'complete' | 'abort', listener: () => void): void
}

export class PageFreezeGuard {
  private readonly live = new Set<GuardedTransaction>()
  private freezes = 0
  private frozen: { readonly restored: Promise<void>; readonly restore: () => void } | undefined
  private unsubscribe: (() => void) | undefined
  private disposed = false

  constructor(private readonly source: PageFreezeSource | undefined) {
    this.follow()
  }

  /** Undefined while the page runs, so a caller that need not wait does not yield. */
  get restored(): Promise<void> | undefined {
    return this.frozen?.restored
  }

  track(tx: GuardedTransaction): void {
    if (this.source === undefined || tx.addEventListener === undefined) return
    const ended = () => {
      this.live.delete(tx)
      this.follow()
    }
    this.live.add(tx)
    this.follow()
    tx.addEventListener('complete', ended)
    tx.addEventListener('abort', ended)
  }

  /**
   * Run storage work that is all-or-nothing, and run it again if a freeze cut it
   * short. Only a failure during a freeze is repeated, so a real refusal still
   * reaches the caller.
   */
  async run<T>(work: () => Promise<T>): Promise<T> {
    for (;;) {
      const freezes = this.freezes
      try {
        return await work()
      } catch (error) {
        if (this.freezes === freezes) throw error
        await this.frozen?.restored
      }
    }
  }

  /** Stop following the page once the last open transaction has ended. */
  dispose(): void {
    this.disposed = true
    this.follow()
  }

  private follow(): void {
    const wanted = !this.disposed || this.live.size > 0
    if (wanted && this.unsubscribe === undefined)
      this.unsubscribe = this.source?.subscribe({
        freeze: () => this.freeze(),
        restore: () => this.restore(),
      })
    else if (!wanted) {
      this.unsubscribe?.()
      this.unsubscribe = undefined
    }
  }

  private freeze(): void {
    if (this.frozen === undefined) {
      let restore!: () => void
      const restored = new Promise<void>((resolve) => {
        restore = resolve
      })
      this.frozen = { restored, restore }
    }
    this.freezes += 1
    for (const tx of [...this.live]) {
      try {
        tx.abort?.()
      } catch {
        // Already committing: it ends without this page.
      }
    }
  }

  private restore(): void {
    this.frozen?.restore()
    this.frozen = undefined
  }
}

/** Another page holds this database's stores and does not let go. The stored rows are intact. */
export class IndexedDbLockedError extends Error {
  override readonly name = 'IndexedDbLockedError'
  constructor(timeoutMs: number) {
    super(`IndexedDB did not answer within ${timeoutMs}ms`)
  }
}

const TICK_MS = 100

/**
 * Ask for the write lock on every store with one tiny request. It says nothing
 * about how much is stored, so a slow phone with a large copy still answers at
 * once; only a lock that is not released stays silent.
 *
 * Time is counted in timer ticks: a phone that suspends the app mid-startup
 * must not come back to an expired deadline.
 */
export async function probeWriteLock(
  db: Pick<IdbDatabaseLike, 'transaction'>,
  stores: readonly string[],
  timeoutMs: number,
  guard?: PageFreezeGuard,
): Promise<void> {
  const tx: IdbTransactionLike = db.transaction([...stores], 'readwrite')
  guard?.track(tx)
  let timer: ReturnType<typeof setInterval> | undefined
  const expired = new Promise<never>((_resolve, reject) => {
    let left = Math.ceil(timeoutMs / TICK_MS)
    timer = setInterval(() => {
      left -= 1
      if (left <= 0) reject(new IndexedDbLockedError(timeoutMs))
    }, TICK_MS)
  })
  const answer = requestAsPromise(tx.objectStore(stores[0] as string).get(['', '']))
  // The abort below fails this request after the race is over.
  answer.catch(() => undefined)
  try {
    await Promise.race([answer, expired])
  } catch (error) {
    try {
      tx.abort()
    } catch {
      // It ended by itself.
    }
    throw error
  } finally {
    clearInterval(timer)
  }
}
