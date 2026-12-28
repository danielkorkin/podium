import { createLogger } from '@podium/logger'

/**
 * FREEING STORAGE A FROZEN PAGE HOLDS (POD-36).
 *
 * WebKit can keep an earlier page of this app in its back/forward cache with a
 * storage transaction still open. No later page gets an answer from those
 * stores, and reloading does not help. The cache holds two pages, though: two
 * more page changes push the stuck one out, and its lock goes with it. So a boot
 * that finds storage locked takes two hops through this app's own address and
 * starts again, with everything saved still there.
 *
 * Measured on iOS 26.5: locked on hops 0 and 1, free from hop 2 on.
 */
const PARAM = 'storage-recovery'
const HOPS = 2
const KEY = 'podium.phone.storage-recovery.v1'
/** One round of hops per this long: storage still locked after it needs the other way out. */
const COOLDOWN_MS = 60_000
/** The page must have finished loading, or WebKit replaces it instead of keeping it. */
const HOP_DELAY_MS = 50
const REACHABLE_MS = 3_000
/** The page by its file name: the server gives an app address to page loads only, and a script a 404. */
const PAGE_URL = '/mobile/index.html'

const log = createLogger('mobile:storage-recovery')

export interface StorageRecoveryEnv {
  location: Pick<Location, 'href' | 'assign' | 'replace'>
  history: Pick<History, 'state' | 'replaceState'>
  storage: Pick<Storage, 'getItem' | 'setItem'>
  now(): number
  /** The app's page can be loaded, so leaving this one cannot end on a browser error. */
  reachable(): Promise<boolean>
  whenLoaded(run: () => void): void
  /** This page came back out of the back/forward cache. */
  onRestored(run: () => void): void
}

function browserEnv(): StorageRecoveryEnv {
  return {
    location: window.location,
    history: window.history,
    storage: window.sessionStorage,
    now: Date.now,
    reachable: async () => {
      // The worker answers a page load from its saved copy, with or without a network.
      if (navigator.serviceWorker?.controller) return true
      try {
        const answer = await fetch(PAGE_URL, {
          cache: 'no-store',
          signal: AbortSignal.timeout(REACHABLE_MS),
        })
        return answer.ok
      } catch {
        return false
      }
    },
    whenLoaded: (run) => {
      const later = () => setTimeout(run, HOP_DELAY_MS)
      if (document.readyState === 'complete') later()
      else window.addEventListener('load', later, { once: true })
    },
    onRestored: (run) =>
      window.addEventListener('pageshow', (event) => {
        if (event.persisted) run()
      }),
  }
}

function hopUrl(href: string, hop: number): string {
  const url = new URL(href)
  if (hop === 0) url.searchParams.delete(PARAM)
  else url.searchParams.set(PARAM, String(hop))
  return url.href
}

/** A page left behind by a hop has nothing to show if the person swipes back to it. */
function leaveIfRestored(env: StorageRecoveryEnv): void {
  env.onRestored(() => env.location.replace(hopUrl(env.location.href, 0)))
}

/**
 * Start the hops. False when a round just ran, or when leaving could strand the
 * person on an error page; the caller then opens without the saved data.
 */
export async function startStorageRecovery(
  env: StorageRecoveryEnv = browserEnv(),
): Promise<boolean> {
  const next = hopUrl(env.location.href, 1)
  try {
    const last = Number(env.storage.getItem(KEY))
    if (last > 0 && env.now() - last < COOLDOWN_MS) return false
    if (!(await env.reachable())) return false
    // Without this record the hops could repeat for ever.
    env.storage.setItem(KEY, String(env.now()))
  } catch {
    return false
  }
  log.warn('saved storage is locked by a frozen page; pushing it out')
  leaveIfRestored(env)
  env.whenLoaded(() => env.location.assign(next))
  return true
}

/**
 * Run before the app starts. True: this page is only a hop, so start nothing.
 * The last hop puts the address back and starts normally.
 */
export function continueStorageRecovery(env: StorageRecoveryEnv = browserEnv()): boolean {
  const hop = Number(new URL(env.location.href).searchParams.get(PARAM))
  if (!Number.isInteger(hop) || hop < 1) return false
  if (hop >= HOPS) {
    env.history.replaceState(env.history.state, '', hopUrl(env.location.href, 0))
    return false
  }
  leaveIfRestored(env)
  env.whenLoaded(() => env.location.assign(hopUrl(env.location.href, hop + 1)))
  return true
}
