/** The `previews` router's procedures (POD-16), generated from its plain family. */
import type { FamilyProcedures } from '../derived-family'
import { plainFamilyProcedures } from '../plain-command/family'
import { type PREVIEW_COMMANDS_TRPC, PREVIEW_PLAIN_FAMILY } from './plain-family'

const PREVIEW_QUERIES = {} as const

export type PreviewProcedures = FamilyProcedures<
  typeof PREVIEW_COMMANDS_TRPC,
  typeof PREVIEW_QUERIES
>

export const previewFamilyProcedures = (): PreviewProcedures =>
  plainFamilyProcedures(PREVIEW_PLAIN_FAMILY, PREVIEW_QUERIES)
