import type { NeedsYouEntry } from '@podium/client-graph/worklist/needs-you'

/** One place in the group. `gone`: it was resolved while the pointer was near, so the
 *  place stays, empty, until the pointer leaves. */
export interface NeedSlot {
  readonly need: NeedsYouEntry
  readonly gone: boolean
}

export const liveSlots = (needs: readonly NeedsYouEntry[]): readonly NeedSlot[] =>
  needs.map((need) => ({ need, gone: false }))

/**
 * The places as they stand while the pointer is over the sidebar: nothing is
 * added, removed or reordered, so what is about to be clicked cannot change.
 */
export function heldSlots(
  slots: readonly NeedSlot[],
  needs: readonly NeedsYouEntry[],
): readonly NeedSlot[] {
  const byKey = new Map(needs.map((need) => [need.key, need]))
  return slots.map((slot) => {
    const need = byKey.get(slot.need.key)
    return need ? { need, gone: false } : { need: slot.need, gone: true }
  })
}

/** How many began to need you since the places were held. */
export function newSince(slots: readonly NeedSlot[], needs: readonly NeedsYouEntry[]): number {
  const known = new Set(slots.map((slot) => slot.need.key))
  return needs.filter((need) => !known.has(need.key)).length
}

/** A held order as the list stands now: what left is dropped, what is new goes last. */
export function orderWithNew(held: readonly string[], now: readonly string[]): readonly string[] {
  const left = held.filter((key) => now.includes(key))
  return [...left, ...now.filter((key) => !held.includes(key))]
}
