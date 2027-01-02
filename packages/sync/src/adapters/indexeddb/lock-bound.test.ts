import type { MutationId } from '@podium/model'
import { actorUser, asUserId } from '@podium/model'
import { describe, expect, it } from 'vitest'
import type { OutboxRecord } from '../../outbox/records'
import { type PageLifecycle, PageTransactions } from '../browser/page-transactions'
import type { IdbDatabaseLike, IdbFactoryLike } from './idb'
import { IndexedDbBusyError } from './lock-bound'
import { ALL_STORES, ENTITY_STORE, OUTBOX_STORE, REPLICA_DB_NAME } from './schema'
import { type DurabilityDegradation, IndexedDbSyncStore } from './store'
import { freshFactory, readDurable } from './test-support'

const PRINCIPAL = asUserId('ada')

const record = (id: string, title = id): OutboxRecord => ({
  mutationId: id as MutationId,
  command: { name: 'issues.close', version: 1, delivery: 'offline-eligible' },
  input: { title },
  partitionKey: 'issue:ADA-1',
  attribution: { actor: actorUser(PRINCIPAL), onBehalfOf: PRINCIPAL },
  state: 'queued',
  queuedAt: 1_700_000_000_000,
  attempts: 0,
})

/** Another page's transaction that never ends until `release`, as a frozen one does not. */
async function holdLock(factory: IdbFactoryLike, mode: 'readonly' | 'readwrite') {
  const db = await new Promise<IdbDatabaseLike>((resolve) => {
    const request = factory.open(REPLICA_DB_NAME)
    request.onsuccess = () => resolve(request.result)
  })
  let held = true
  const tx = db.transaction([...ALL_STORES], mode)
  const again = () => {
    if (held) tx.objectStore(ENTITY_STORE).get(['', '', '']).onsuccess = again
  }
  again()
  return () => {
    held = false
    db.close()
  }
}

const open = (factory: IdbFactoryLike, extra: object = {}) =>
  IndexedDbSyncStore.open({ factory, onDegraded: () => {}, ...extra })

const put = (store: IndexedDbSyncStore, row: OutboxRecord) =>
  store
    .viewFor(PRINCIPAL)
    .outbox.apply({ put: [row], expect: [{ mutationId: row.mutationId, expect: 'absent' }] })

const queued = async (factory: IdbFactoryLike) =>
  ((await readDurable(factory))[OUTBOX_STORE] as { mutationId: string }[]).map((r) => r.mutationId)

it('does not repeat a write that finished without the page', async () => {
  const factory = freshFactory()
  let page!: Parameters<PageLifecycle['subscribe']>[0]
  const pageTransactions = new PageTransactions({
    subscribe: (listener) => {
      page = listener
    },
  })
  const store = await open(factory, { pageTransactions })
  const saving = put(store, record('once'))
  // Left at every point of the write; whichever side of its commit that is,
  // a repeat of a finished one would conflict with its own row.
  for (let i = 0; i < 20; i += 1) {
    page.kept()
    page.shown()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  expect(await saving).toEqual({ ok: true })
  expect(await queued(factory)).toEqual(['once'])
  store.close()
})

describe('storage another page keeps locked', () => {
  it.each([
    'readonly',
    'readwrite',
  ] as const)('is reported in bounded time behind a %s transaction, with nothing deleted', async (mode) => {
    const factory = freshFactory()
    const first = await open(factory)
    await put(first, record('waiting'))
    first.close()
    const release = await holdLock(factory, mode)
    const reports: DurabilityDegradation[] = []
    const store = await open(factory, {
      lockTimeoutMs: 200,
      onDegraded: (report: DurabilityDegradation) => reports.push(report),
    })
    expect(store.durability()).toBe('unavailable')
    expect(reports[0]?.error).toBeInstanceOf(IndexedDbBusyError)
    release()

    const again = await open(factory, { lockTimeoutMs: 2_000 })
    expect((await again.viewFor(PRINCIPAL).outbox.read()).map((r) => r.mutationId)).toEqual([
      'waiting',
    ])
    again.close()
  })

  it('gives its stand-in database’s queued writes back once, behind its own', async () => {
    const factory = freshFactory()
    const main = await open(factory)
    const standIn = await open(factory, { databaseName: 'stand-in' })
    await put(main, record('a'))
    await put(standIn, record('a', 'stale copy'))
    await put(standIn, record('c'))
    await put(standIn, record('b'))
    expect(await main.adoptOutboxOf(standIn)).toBe(2)
    expect(await main.adoptOutboxOf(standIn)).toBe(0)
    main.close()
    standIn.close()

    const reopened = await open(factory)
    const rows = await reopened.viewFor(PRINCIPAL).outbox.read()
    expect(rows.map((row) => row.mutationId)).toEqual(['a', 'c', 'b'])
    expect(rows[0]?.input).toEqual({ title: 'a' })
    reopened.close()
  })
})
