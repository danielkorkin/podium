/** Which phones may receive a push for a member, right now (POD-177). */
import { memberSignIns } from '@podium/identity'
import type { UserId } from '@podium/model'
import type { SessionStore } from '../../store'
import type { PushDeviceRow } from '../../store/push-devices'

export interface Phone extends PushDeviceRow {
  readonly deviceName: string
}

/**
 * The member's registered phones whose sign-in still stands. Sign-out, a removed device and a
 * removed member delete the registration at once; this check also covers a sign-in that expired, a
 * member who was disabled, and a cleanup that was missed. A registration without a live sign-in is
 * deleted here. Two reads, and none of the identity tables when the member has no phone.
 */
export async function phonesOf(
  store: SessionStore,
  userId: UserId,
  bundleId: string,
  now = Date.now(),
): Promise<Phone[]> {
  const rows = await store.pushDevices.ofMember(userId)
  if (rows.length === 0) return []
  const signIns = new Map(
    (
      await memberSignIns(store.identityDatabase(), {
        workspaceId: store.workspaceId,
        memberId: userId,
        now: new Date(now),
      })
    ).map((signIn) => [signIn.id, signIn.deviceName]),
  )
  const phones: Phone[] = []
  for (const row of rows) {
    if (!signIns.has(row.signInId)) await store.pushDevices.removeSignIn(row.signInId)
    else if (row.bundleId === bundleId)
      phones.push({ ...row, deviceName: signIns.get(row.signInId) || 'iPhone' })
  }
  return phones
}

/** The server profile a push belongs to: what `/auth/status` calls `syncBoundaryId`. */
export const serverIdOf = async (store: SessionStore): Promise<string> =>
  (await store.secrets.installationIdentity()).installationId
