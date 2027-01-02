import {
  clearPhoneStandInMark,
  markPhoneStandIn,
  PHONE_STAND_IN_STORE_KEY,
  phoneStandInMarked,
} from '@podium/client-core/accounts'
import { retainReplicaEntity } from '@podium/client-core/replica'
import { createLogger } from '@podium/logger'
import { browserPageTransactions } from '@podium/sync/adapters/browser'
import {
  type DurabilityDegradation,
  type IdbFactoryLike,
  type IdbKeyRangeLike,
  IndexedDbBusyError,
  IndexedDbOpenTimeoutError,
  IndexedDbSyncStore,
} from '@podium/sync/adapters/indexeddb'
import { startStorageRecovery } from '../lib/phone-storage-recovery'

const log = createLogger('mobile:entity-store')

/** One tiny request answers in milliseconds however much is stored. */
const LOCK_TIMEOUT_MS = 4_000

/** What `openMobileReplicaStore` reports when it opened the stand-in database. */
export const STORAGE_LOCKED = 'locked'

const standInOf = (databaseName: string) => `${databaseName}.stand-in`
const factory = () => globalThis.indexedDB as unknown as IdbFactoryLike

async function open(
  databaseName: string,
  onDegraded: (degradation: DurabilityDegradation) => void,
): Promise<IndexedDbSyncStore> {
  return IndexedDbSyncStore.open({
    factory: factory(),
    keyRange: (globalThis as { IDBKeyRange?: IdbKeyRangeLike }).IDBKeyRange,
    databaseName,
    retainEntity: retainReplicaEntity,
    pageTransactions: browserPageTransactions(),
    lockTimeoutMs: LOCK_TIMEOUT_MS,
    onDegraded,
  })
}

/** `blocked` is not a refusal: the delete still runs once the last connection has closed. */
const deleteDatabase = (name: string) =>
  new Promise<void>((resolve, reject) => {
    const request = factory().deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })

const locks = () => (globalThis.navigator as Navigator | undefined)?.locks

/** Held for as long as this page lives, so no other tab deletes the stand-in under it. */
function holdStandIn(): void {
  locks()
    ?.request(PHONE_STAND_IN_STORE_KEY, { mode: 'shared' }, () => new Promise(() => {}))
    .catch((error: unknown) => log.warn('stand-in lock refused', { err: error }))
}

/**
 * Move what was queued while the main database was locked into it, then drop the
 * stand-in. Resolves once the writes are moved; the delete finishes on its own.
 * While another tab still uses the stand-in, it is left for a later start.
 */
async function takeOverStandIn(store: IndexedDbSyncStore, databaseName: string): Promise<void> {
  if (!phoneStandInMarked() || store.durability() !== 'durable') return
  await new Promise<void>((moved) => {
    const takeOver = async () => {
      const standIn = await open(standInOf(databaseName), () => {})
      try {
        // Unreadable now is not empty: the writes stay for the next start.
        if (standIn.durability() !== 'durable') return
        const adopted = await store.adoptOutboxOf(standIn)
        log.info('queued writes moved back to the main database', { adopted })
      } finally {
        standIn.close()
      }
      moved()
      await deleteDatabase(standInOf(databaseName))
      clearPhoneStandInMark()
    }
    const run =
      locks()?.request(PHONE_STAND_IN_STORE_KEY, { ifAvailable: true }, (lock) =>
        lock ? takeOver() : null,
      ) ?? takeOver()
    run
      .catch((error: unknown) =>
        log.warn('queued writes are still in the stand-in database', { err: error }),
      )
      .finally(moved)
  })
}

/**
 * Open the durable entity store used by the Expo web runtime.
 *
 * This platform file is a bundle boundary: the browser must not carry the
 * native SQLite bridge or its WASM asset when IndexedDB is the chosen engine.
 */
export async function openMobileEntityStore(
  databaseName: string,
  onDegraded: (cause: string) => void,
): Promise<IndexedDbSyncStore> {
  const store = await open(databaseName, (degradation) => onDegraded(String(degradation.cause)))
  await takeOverStandIn(store, databaseName)
  return store
}

/**
 * The same store for the app's own start, which must end in a usable app even
 * when a frozen page keeps the saved data locked (POD-36):
 *
 *  1. Push the frozen page out and start again. Everything saved is then there.
 *  2. Still locked: open a stand-in database and load from the network. The main
 *     one is left exactly as it is, and `STORAGE_LOCKED` is reported. Writes
 *     queued meanwhile are durable in the stand-in and move over at the next
 *     start that gets an answer.
 */
export async function openMobileReplicaStore(
  databaseName: string,
  onDegraded: (cause: string) => void,
): Promise<IndexedDbSyncStore> {
  let locked: unknown
  const store = await open(databaseName, (degradation) => {
    if (
      degradation.error instanceof IndexedDbBusyError ||
      degradation.error instanceof IndexedDbOpenTimeoutError
    )
      locked = degradation.error
    else onDegraded(String(degradation.cause))
  })
  if (locked === undefined) {
    await takeOverStandIn(store, databaseName)
    return store
  }
  store.close()
  // The page is leaving. The boot watchdog still offers Retry if it does not.
  if (await startStorageRecovery()) return new Promise(() => {})
  log.error('saved storage stays locked; running from the network', { err: locked })
  try {
    markPhoneStandIn()
  } catch {
    // Without the mark its queued writes could never be found again.
    throw locked
  }
  holdStandIn()
  const standIn = await open(standInOf(databaseName), (degradation) =>
    onDegraded(String(degradation.cause)),
  )
  // Signing out here cannot reach the locked copy, so it must not report success:
  // the account's cleanup stays pending and runs once the main database opens.
  const erase = standIn.erasePrincipal.bind(standIn)
  standIn.erasePrincipal = async (principal) => {
    await erase(principal)
    throw locked
  }
  if (standIn.durability() === 'durable') onDegraded(STORAGE_LOCKED)
  return standIn
}
