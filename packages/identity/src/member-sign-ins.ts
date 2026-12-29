/** Which device sign-ins of a member are still good, for a process that holds only the database. */
import { liveSignInsOfMember } from './membership/statements'
import { pgIdentityTables } from './schema/pg'
import { sqliteIdentityTables } from './schema/sqlite'
import { registerHandle } from './statements'
import type { IdentityDatabase } from './types'

/**
 * The unexpired sign-ins of an ACTIVE member, by id: none for a disabled or removed one. The
 * background worker, which holds no identity seam, asks this before every push to a device
 * (POD-177). One read.
 */
export async function memberSignIns(
  database: IdentityDatabase,
  input: { workspaceId: string; memberId: string; now: Date },
): Promise<{ id: string; deviceName: string | null }[]> {
  registerHandle(
    database.db,
    database.dialect === 'pg' ? pgIdentityTables : sqliteIdentityTables,
    database.dialect,
  )
  return await liveSignInsOfMember(database.db).run(input)
}
