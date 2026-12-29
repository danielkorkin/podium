import { browserMetadataStorage } from './storage'

/**
 * Set while the phone web app's stand-in database may hold writes the main one has not taken over.
 * Read before any replica opens, so it is an installation record. Phones already hold this key.
 */
export const PHONE_STAND_IN_STORE_KEY = 'podium.phone.stand-in-store.v1'

export function phoneStandInMarked(): boolean {
  try {
    return browserMetadataStorage.getItem(PHONE_STAND_IN_STORE_KEY) === '1'
  } catch {
    return false
  }
}

/** Throws when the browser refuses it: without the mark the stand-in's writes are never found. */
export function markPhoneStandIn(): void {
  browserMetadataStorage.setItem(PHONE_STAND_IN_STORE_KEY, '1')
}

export function clearPhoneStandInMark(): void {
  browserMetadataStorage.removeItem(PHONE_STAND_IN_STORE_KEY)
}
