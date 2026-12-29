/** THE APPLE PUSH SURFACE: the commands from their contracts, the queries from their table. */
import type { FamilyProcedures } from '../derived-family'
import { plainFamilyProcedures } from '../plain-command/family'
import { APPLE_PUSH_PLAIN_FAMILY } from './plain-family'
import { APPLE_PUSH_QUERIES } from './queries'
import type { APPLE_PUSH_COMMANDS_TRPC } from './registry'

export type ApplePushProcedures = FamilyProcedures<
  typeof APPLE_PUSH_COMMANDS_TRPC,
  typeof APPLE_PUSH_QUERIES
>

export const applePushFamilyProcedures = (): ApplePushProcedures =>
  plainFamilyProcedures(APPLE_PUSH_PLAIN_FAMILY, APPLE_PUSH_QUERIES)
