// @vitest-environment happy-dom
import type { MutationId } from '@podium/model'
import { actorUser, asUserId } from '@podium/model'
import type { OutboxRecord } from '@podium/sync/outbox'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const recovery = vi.hoisted(() => ({ start: vi.fn(async () => false) }))
vi.mock('../lib/phone-storage-recovery', () => ({ startStorageRecovery: recovery.start }))

import {
  type openMobileEntityStore,
  openMobileReplicaStore,
  STORAGE_LOCKED,
} from './mobile-entity-store.web'

const DB = 'podium-replica.db'
const ME = asUserId('ada')
const record = (id: string): OutboxRecord => ({
  mutationId: id as MutationId,
  command: { name: 'issues.close', version: 1, delivery: 'offline-eligible' },
  input: {},
  partitionKey: 'p',
  attribution: { actor: actorUser(ME), onBehalfOf: ME },
  state: 'queued',
  queuedAt: 1,
  attempts: 0,
})
type Store = Awaited<ReturnType<typeof openMobileEntityStore>>
const send = (store: Store, id: string) =>
  store.viewFor(ME).outbox.apply({
    put: [record(id)],
    expect: [{ mutationId: id as MutationId, expect: 'absent' }],
  })
const queued = async (store: Store) =>
  (await store.viewFor(ME).outbox.read()).map((row) => row.mutationId)

/** A transaction of another page that does not end until released. */
async function lock(): Promise<() => void> {
  const db = await new Promise<IDBDatabase>((resolve) => {
    const request = indexedDB.open(DB)
    request.onsuccess = () => resolve(request.result)
  })
  let held = true
  const names = [...db.objectStoreNames]
  const tx = db.transaction(names, 'readwrite')
  const again = () => {
    if (held) tx.objectStore(names[0] as string).get(['', '', '']).onsuccess = again
  }
  again()
  return () => {
    held = false
    db.close()
  }
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', IDBKeyRange)
  localStorage.clear()
  recovery.start.mockReset().mockResolvedValue(false)
  // The lock deadline is counted in ticks; run them fast instead of waiting seconds.
  const tick = globalThis.setInterval
  vi.spyOn(globalThis, 'setInterval').mockImplementation(((run: () => void, ms = 0) =>
    tick(run, ms / 20)) as typeof setInterval)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('opens on live data when the lock stays, and loses no queued send either side of it', async () => {
  const before = await openMobileReplicaStore(DB, () => {})
  await send(before, 'queued-before')
  before.close()
  const release = await lock()

  const notices: string[] = []
  const during = await openMobileReplicaStore(DB, (cause) => notices.push(cause))
  expect(recovery.start).toHaveBeenCalledOnce()
  expect(notices).toEqual([STORAGE_LOCKED])
  expect(during.durability()).toBe('durable')
  // The stored key itself: phones already hold it, so it may not change.
  expect(localStorage.getItem('podium.phone.stand-in-store.v1')).toBe('1')
  await send(during, 'queued-during')
  during.close()
  release()

  const after = await openMobileReplicaStore(DB, () => {})
  expect(await queued(after)).toEqual(['queued-before', 'queued-during'])
  after.close()
  await vi.waitFor(() => expect(localStorage).toHaveLength(0))
  expect((await indexedDB.databases()).map((db) => db.name)).toEqual([DB])
})

it('leaves the stand-in alone while another tab still queues writes in it', async () => {
  const held = new Set<string>()
  vi.stubGlobal('navigator', {
    locks: {
      request: async (name: string, options: LockOptions, run: (lock: unknown) => unknown) => {
        if (options.ifAvailable) return run(held.has(name) ? null : {})
        held.add(name)
        return run({})
      },
    },
  })
  ;(await openMobileReplicaStore(DB, () => {})).close()
  const release = await lock()
  const otherTab = await openMobileReplicaStore(DB, () => {})
  release()

  const early = await openMobileReplicaStore(DB, () => {})
  await send(otherTab, 'queued-later')
  otherTab.close()
  early.close()
  held.clear() // The other tab is gone.

  const after = await openMobileReplicaStore(DB, () => {})
  expect(await queued(after)).toEqual(['queued-later'])
  after.close()
})

it('opens no stand-in when the browser refuses to remember it', async () => {
  ;(await openMobileReplicaStore(DB, () => {})).close()
  const release = await lock()
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {
      throw new Error('refused')
    },
  })
  await expect(openMobileReplicaStore(DB, () => {})).rejects.toThrow(/did not answer/)
  expect((await indexedDB.databases()).map((db) => db.name)).toEqual([DB])
  release()
})

it('waits for the page to leave when the stuck page can be pushed out', async () => {
  ;(await openMobileReplicaStore(DB, () => {})).close()
  const release = await lock()
  recovery.start.mockResolvedValue(true)
  const opened = vi.fn()
  void openMobileReplicaStore(DB, () => {}).then(opened)
  await vi.waitFor(() => expect(recovery.start).toHaveBeenCalled())
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(opened).not.toHaveBeenCalled()
  release()
})

it('never reports an account erased while its saved copy is locked away', async () => {
  ;(await openMobileReplicaStore(DB, () => {})).close()
  const release = await lock()
  const store = await openMobileReplicaStore(DB, () => {})
  await expect(store.erasePrincipal(ME)).rejects.toThrow(/did not answer/)
  store.close()
  release()
})
