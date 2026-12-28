import { describe, expect, it, vi } from 'vitest'
import {
  continueStorageRecovery,
  type StorageRecoveryEnv,
  startStorageRecovery,
} from './phone-storage-recovery'

const HOME = 'https://podium.example/mobile/work?tab=mine#row'

function browser(reachable = true) {
  const session = new Map<string, string>()
  const visited: string[] = []
  let now = 1_000_000
  let href = HOME
  let restored: (() => void) | undefined
  const env: StorageRecoveryEnv = {
    location: {
      get href() {
        return href
      },
      assign: (to) => {
        href = String(to)
        visited.push(href)
      },
      replace: vi.fn((to) => {
        href = String(to)
      }),
    } as StorageRecoveryEnv['location'],
    history: {
      state: { key: 'kept' },
      replaceState: vi.fn((_state, _title, to) => {
        href = String(to)
      }),
    },
    storage: {
      getItem: (key) => session.get(key) ?? null,
      setItem: (key, value) => void session.set(key, value),
    },
    now: () => now,
    reachable: async () => reachable,
    whenLoaded: (run) => run(),
    onRestored: (run) => {
      restored = run
    },
  }
  return {
    env,
    visited,
    href: () => href,
    restore: () => restored?.(),
    wait: (ms: number) => {
      now += ms
    },
  }
}

describe('phone storage recovery', () => {
  it('leaves the locked page through two hops and ends on the same address', async () => {
    const { env, visited, href } = browser()
    expect(await startStorageRecovery(env)).toBe(true)
    expect(continueStorageRecovery(env)).toBe(true)
    expect(continueStorageRecovery(env)).toBe(false)
    // Two page changes, each to a different address: a reload frees nothing.
    expect(visited).toHaveLength(2)
    expect(new Set([HOME, ...visited]).size).toBe(3)
    expect(href()).toBe(HOME)
    expect(env.history.replaceState).toHaveBeenCalledWith({ key: 'kept' }, '', HOME)
  })

  it('runs one round, then leaves the next choice to the caller until some time has passed', async () => {
    const { env, wait } = browser()
    expect(await startStorageRecovery(env)).toBe(true)
    expect(await startStorageRecovery(env)).toBe(false)
    wait(61_000)
    expect(await startStorageRecovery(env)).toBe(true)
  })

  it('stays when the page could not be loaded again', async () => {
    const { env, visited } = browser(false)
    expect(await startStorageRecovery(env)).toBe(false)
    expect(visited).toEqual([])
  })

  it('stays when it could not remember that it already tried', async () => {
    const { env, visited } = browser()
    env.storage.setItem = () => {
      throw new Error('denied')
    }
    expect(await startStorageRecovery(env)).toBe(false)
    expect(visited).toEqual([])
  })

  it('opens the app when someone swipes back to a hop', async () => {
    const { env, href, restore } = browser()
    await startStorageRecovery(env)
    continueStorageRecovery(env)
    restore()
    expect(env.location.replace).toHaveBeenCalledWith(HOME)
    expect(href()).toBe(HOME)
  })

  it('does nothing on an ordinary start', () => {
    const { env, visited } = browser()
    expect(continueStorageRecovery(env)).toBe(false)
    expect(visited).toEqual([])
    expect(env.history.replaceState).not.toHaveBeenCalled()
  })

  it('asks for the page by its file name, the only one the server gives a script', async () => {
    const { env } = browser()
    vi.stubGlobal('window', { ...env, sessionStorage: env.storage, addEventListener: vi.fn() })
    vi.stubGlobal('document', { readyState: 'loading' })
    vi.stubGlobal('navigator', {})
    const fetched = vi.fn(async (url: string) => ({ ok: url === '/mobile/index.html' }))
    vi.stubGlobal('fetch', fetched)
    try {
      expect(await startStorageRecovery()).toBe(true)
      expect(fetched).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
