/**
 * THE APPLE PUSH CONFIGURATION (POD-177): the server owner's key, sealed in the vault with the IDs
 * it signs under, and the public half beside it. Read from the database at every use.
 */
import type { ApplePushSettings, ApplePushStatus } from '@podium/model'
import { z } from 'zod'
import type { SessionStore } from '../../store'
import type { ApnsCredentials } from './apns-client'

const StoredConfig = z.object({
  bundleId: z.string(),
  keyId: z.string(),
  teamId: z.string(),
  updatedAt: z.string(),
})
export type StoredApplePushConfig = z.infer<typeof StoredConfig>

const SealedKey = z.object({ key: z.string(), keyId: z.string(), teamId: z.string() })

export interface ApplePush {
  readonly bundleId: string
  readonly credentials: ApnsCredentials
}

type ConfigStore = Pick<SessionStore, 'settings' | 'secrets' | 'database'>

/** Hosted servers do not offer it: a sender there cannot ask whether a sign-in still stands. */
export const applePushAvailable = (store: ConfigStore): boolean =>
  store.database.capabilities.applePush

/** The public half; undefined when nothing is configured, also after a vault reset. */
export async function applePushConfig(
  store: ConfigStore,
): Promise<StoredApplePushConfig | undefined> {
  if (!applePushAvailable(store)) return undefined
  const json = await store.settings.applePushConfig()
  if (json === undefined || !(await store.secrets.hasApplePushKey())) return undefined
  return StoredConfig.parse(JSON.parse(json))
}

export async function applePushStatus(store: ConfigStore): Promise<ApplePushStatus> {
  const config = await applePushConfig(store)
  return config ? { configured: true, bundleId: config.bundleId } : { configured: false }
}

export async function applePushSettings(store: ConfigStore): Promise<ApplePushSettings> {
  const config = await applePushConfig(store)
  return config
    ? { configured: true, available: true, ...config }
    : { configured: false, available: applePushAvailable(store) }
}

/** The configuration with its key opened, for the sender alone. Rejects when the vault is locked. */
export async function openApplePush(store: ConfigStore): Promise<ApplePush | undefined> {
  const config = await applePushConfig(store)
  if (!config) return undefined
  const sealed = await store.secrets.applePushKey()
  if (sealed === undefined) return undefined
  // The IDs sealed with the key are the ones it signs under, whatever a write in between changed.
  return { bundleId: config.bundleId, credentials: readSealedKey(sealed) }
}

function readSealedKey(sealed: string): ApnsCredentials {
  try {
    return SealedKey.parse(JSON.parse(sealed))
  } catch {
    // The cause would quote the text it could not read, which holds the key.
    throw new Error('the stored Apple push key cannot be read')
  }
}

export const sealedKeyText = (credentials: ApnsCredentials): string =>
  JSON.stringify(SealedKey.parse(credentials))
