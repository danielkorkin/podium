import type { IdbTransactionLike } from './idb'

/**
 * Bound the wait for a lock at startup. Far above a commit of another tab (their size is
 * bounded, `GROUP_COMMIT_BOUNDS`), so only a lock nobody gives back runs into it.
 */
export const IDB_LOCK_TIMEOUT_MS = 20_000

/** Another page holds this database's stores and does not let go. The stored rows are intact. */
export class IndexedDbBusyError extends Error {
  override readonly name = 'IndexedDbBusyError'
  constructor(timeoutMs: number) {
    super(`IndexedDB gave no lock within ${timeoutMs}ms: another page holds the database`)
  }
}

const TICK_MS = 100

/**
 * Run `body`, but give up when `tx` gets no lock within `timeoutMs` (POD-9596, POD-36). Its
 * first request is answered as soon as it has its locks; what it does after that may take as
 * long as it needs, as the first index build of a large store does.
 *
 * Time is counted in timer ticks: a phone that suspends the app mid-startup must not come back
 * to an expired deadline.
 */
export async function withinLockBound<T, Tx extends Pick<IdbTransactionLike, 'abort'>>(
  tx: Tx & { objectStore(name: string): { get(key: unknown): { onsuccess: unknown } } },
  store: string,
  timeoutMs: number,
  body: (tx: Tx) => Promise<T>,
): Promise<T> {
  let timer: ReturnType<typeof setInterval> | undefined
  const held = new Promise<never>((_, reject) => {
    let left = Math.ceil(timeoutMs / TICK_MS)
    timer = setInterval(() => {
      left -= 1
      if (left > 0) return
      clearInterval(timer)
      reject(new IndexedDbBusyError(timeoutMs))
      try {
        tx.abort()
      } catch {
        // It ended in this very moment.
      }
    }, TICK_MS)
  })
  tx.objectStore(store).get(['', '', '']).onsuccess = () => clearInterval(timer)
  try {
    return await Promise.race([body(tx), held])
  } finally {
    clearInterval(timer)
  }
}
