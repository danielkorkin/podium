// workspace-scoped (POD-6959)
/**
 * APPLE PUSH REGISTRATIONS: the `push_devices` table (POD-177). Rows only. Who may register is the
 * route's (`push-device-route.ts`), and whether the sign-in still stands is asked of the identity
 * package before every send (`modules/apple-push/recipients.ts`).
 */
import type { ApplePushEnvironment, UserId } from '@podium/model'
import { eq, isNotNull, lte, ne, or, sql } from 'drizzle-orm'
import type { pushDevices } from '../migrations/schema'
import type { TransactionRunner, WorkspaceDb, WorkspaceQueries } from './executor/sync-drizzle'
import { inWorkspace, param, prepared, preparedFamily, WORKSPACE } from './executor/sync-drizzle'

const P = (name: string) => sql.placeholder(name)

export type PushDeviceRow = Omit<typeof pushDevices.$inferSelect, 'workspaceId'>

/** The three tokens of a phone, by their column. */
export type PushTokenColumn = 'deviceToken' | 'startToken' | 'activityToken'
const TOKEN_COLUMNS: readonly PushTokenColumn[] = ['deviceToken', 'startToken', 'activityToken']

/** What the server keeps about the phone's Live Activity. */
export type PushActivityState = Pick<
  PushDeviceRow,
  | 'activityId'
  | 'activityToken'
  | 'activityStartedAt'
  | 'startClaimedAt'
  | 'burstUsed'
  | 'quietSince'
  | 'waitingSeenAt'
  | 'waitingSeen'
  | 'sentHash'
  | 'sentAttention'
  | 'sentAt'
  | 'holdUntil'
>

/** The state of a phone that never had an activity from this server. */
export const NEW_ACTIVITY_STATE: PushActivityState = {
  activityId: null,
  activityToken: null,
  activityStartedAt: null,
  startClaimedAt: null,
  burstUsed: false,
  quietSince: null,
  waitingSeenAt: 0,
  waitingSeen: 0,
  sentHash: null,
  sentAttention: null,
  sentAt: null,
  holdUntil: null,
}

const deviceOfSignIn = prepared((db, t) =>
  db
    .select()
    .from(t.pushDevices)
    .where(
      inWorkspace(
        t.pushDevices,
        eq(t.pushDevices.signInId, param(t.pushDevices.signInId, 'signInId')),
      ),
    )
    .prepare(),
)

const devicesOfMember = prepared((db, t) =>
  db
    .select()
    .from(t.pushDevices)
    .where(
      inWorkspace(t.pushDevices, eq(t.pushDevices.userId, param(t.pushDevices.userId, 'userId'))),
    )
    .prepare(),
)

/** The members with a phone that shows, or may start, a Live Activity. */
const membersWithActivities = prepared((db, t) =>
  db
    .selectDistinct({ userId: t.pushDevices.userId })
    .from(t.pushDevices)
    .where(
      inWorkspace(
        t.pushDevices,
        or(isNotNull(t.pushDevices.activityToken), isNotNull(t.pushDevices.startToken)),
      ),
    )
    .prepare(),
)

/** A token belongs to the sign-in that sent it last. */
const takeToken = preparedFamily((db, t, column: PushTokenColumn) =>
  db
    .update(t.pushDevices)
    .set({ [column]: null })
    .where(
      inWorkspace(
        t.pushDevices,
        eq(t.pushDevices[column], param(t.pushDevices[column], 'token')),
        ne(t.pushDevices.signInId, param(t.pushDevices.signInId, 'signInId')),
      ),
    )
    .prepare(),
)

/** Apple refused this token. One registered again after `deadAt` stays. */
const dropToken = preparedFamily((db, t, column: PushTokenColumn) =>
  db
    .update(t.pushDevices)
    .set({ [column]: null })
    .where(
      inWorkspace(
        t.pushDevices,
        eq(t.pushDevices[column], param(t.pushDevices[column], 'token')),
        lte(t.pushDevices.registeredAt, param(t.pushDevices.registeredAt, 'deadAt')),
      ),
    )
    .prepare(),
)

const registrationValues = {
  userId: P('userId'),
  bundleId: P('bundleId'),
  environment: P('environment'),
  private: P('private'),
  deviceToken: P('deviceToken'),
  startToken: P('startToken'),
  registeredAt: P('registeredAt'),
}
const activityValues = {
  activityId: P('activityId'),
  activityToken: P('activityToken'),
  activityStartedAt: P('activityStartedAt'),
  startClaimedAt: P('startClaimedAt'),
  burstUsed: P('burstUsed'),
  quietSince: P('quietSince'),
  waitingSeenAt: P('waitingSeenAt'),
  waitingSeen: P('waitingSeen'),
  sentHash: P('sentHash'),
  sentAttention: P('sentAttention'),
  sentAt: P('sentAt'),
  holdUntil: P('holdUntil'),
}

const upsertDevice = prepared((db, t) =>
  db
    .insert(t.pushDevices)
    .values({
      workspaceId: WORKSPACE,
      signInId: P('signInId'),
      ...registrationValues,
      ...activityValues,
    })
    .onConflictDoUpdate({
      target: [t.pushDevices.workspaceId, t.pushDevices.signInId],
      set: { ...registrationValues, ...activityValues },
    })
    .prepare(),
)

/** Only while the registration is the one the caller read. */
const updateActivity = prepared((db, t) =>
  db
    .update(t.pushDevices)
    .set(activityValues)
    .where(
      inWorkspace(
        t.pushDevices,
        eq(t.pushDevices.signInId, param(t.pushDevices.signInId, 'signInId')),
        eq(t.pushDevices.registeredAt, param(t.pushDevices.registeredAt, 'seen')),
      ),
    )
    .prepare(),
)

const deleteSignInDevice = prepared((db, t) =>
  db
    .delete(t.pushDevices)
    .where(
      inWorkspace(
        t.pushDevices,
        eq(t.pushDevices.signInId, param(t.pushDevices.signInId, 'signInId')),
      ),
    )
    .prepare(),
)

const deleteMemberDevices = prepared((db, t) =>
  db
    .delete(t.pushDevices)
    .where(
      inWorkspace(t.pushDevices, eq(t.pushDevices.userId, param(t.pushDevices.userId, 'userId'))),
    )
    .prepare(),
)

const deleteOtherBundles = prepared((db, t) =>
  db
    .delete(t.pushDevices)
    .where(
      inWorkspace(
        t.pushDevices,
        ne(t.pushDevices.bundleId, param(t.pushDevices.bundleId, 'bundleId')),
      ),
    )
    .prepare(),
)

const deleteAllDevices = prepared((db, t) =>
  db.delete(t.pushDevices).where(inWorkspace(t.pushDevices)).prepare(),
)

/** One phone's registration, merged by the caller with what was there. */
export interface PushRegistration {
  readonly signInId: string
  readonly userId: UserId
  readonly bundleId: string
  readonly environment: ApplePushEnvironment
  readonly private: boolean
  readonly deviceToken: string | null
  readonly startToken: string | null
  readonly registeredAt: number
}

/** The row without its workspace, which only the store's handle may name in a write. */
const deviceOf = ({
  workspaceId: _workspace,
  ...row
}: typeof pushDevices.$inferSelect): PushDeviceRow => row

export class PushDevicesRepository {
  private readonly db: WorkspaceDb
  readonly createOrJoinTransaction: TransactionRunner

  constructor(queries: WorkspaceQueries) {
    this.db = queries.db
    this.createOrJoinTransaction = queries.createOrJoinTransaction
  }

  async get(signInId: string): Promise<PushDeviceRow | undefined> {
    const row = await deviceOfSignIn(this.db).get({ signInId })
    return row && deviceOf(row)
  }

  async ofMember(userId: UserId): Promise<PushDeviceRow[]> {
    return (await devicesOfMember(this.db).all({ userId })).map(deviceOf)
  }

  async membersWithActivities(): Promise<UserId[]> {
    return (await membersWithActivities(this.db).all()).map((row) => row.userId)
  }

  /** Store a registration, taking its tokens from any other sign-in that held them. */
  async save(registration: PushRegistration, activity: PushActivityState): Promise<void> {
    // The registration last: the state may be a whole row as it was read.
    const row = { ...activity, ...registration }
    await this.createOrJoinTransaction(async () => {
      for (const column of TOKEN_COLUMNS) {
        const token = row[column]
        if (token !== null)
          await takeToken(this.db, column).run({ token, signInId: registration.signInId })
      }
      await upsertDevice(this.db).run({ ...row })
    })
  }

  /** False, and nothing written, when the phone registered again since `seen`. */
  async saveActivity(
    device: Pick<PushDeviceRow, 'signInId' | 'registeredAt'>,
    activity: PushActivityState,
  ): Promise<boolean> {
    const result = await updateActivity(this.db).run({
      ...activity,
      signInId: device.signInId,
      seen: device.registeredAt,
    })
    return result.changes > 0
  }

  /** False when the phone registered the token again after `deadAt`: it stays. */
  async dropToken(column: PushTokenColumn, token: string, deadAt: number): Promise<boolean> {
    return (await dropToken(this.db, column).run({ token, deadAt })).changes > 0
  }

  async removeSignIn(signInId: string): Promise<void> {
    await deleteSignInDevice(this.db).run({ signInId })
  }

  async removeMember(userId: UserId): Promise<void> {
    await deleteMemberDevices(this.db).run({ userId })
  }

  /** The app's bundle ID changed: tokens of the old app are of no use. */
  async removeOtherBundles(bundleId: string): Promise<void> {
    await deleteOtherBundles(this.db).run({ bundleId })
  }

  async removeAll(): Promise<void> {
    await deleteAllDevices(this.db).run()
  }
}
