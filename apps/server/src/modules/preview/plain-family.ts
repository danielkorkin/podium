/**
 * `previews.open` and `previews.run` on the plain path (POD-16): answered by the process that serves previews, the
 * machine child of a self-hosted server (`machine-child-procedures.ts`).
 */
import { PREVIEW_CONTRACTS } from '@podium/commands'
import type {
  PreviewOpenAnswer,
  PreviewOpenInput,
  PreviewRunAnswer,
  PreviewRunInput,
} from '@podium/protocol'
import type { FamilyState } from '../derived-family'
import { definePlainFamily } from '../plain-command/declare'

/** What a request may ask of the open previews, as the person and device it came from. */
export interface RequestPreviews {
  open(input: PreviewOpenInput): Promise<PreviewOpenAnswer>
  run(input: PreviewRunInput): Promise<PreviewRunAnswer>
}

const open = async (
  previews: RequestPreviews | undefined,
  input: PreviewOpenInput,
): Promise<PreviewOpenAnswer> =>
  previews
    ? await previews.open(input)
    : { ok: false, reason: 'unavailable', message: 'This server does not serve live previews.' }

const run = async (
  previews: RequestPreviews | undefined,
  input: PreviewRunInput,
): Promise<PreviewRunAnswer> =>
  previews
    ? await previews.run(input)
    : { state: 'refused', message: 'This server does not serve live previews.' }

export const PREVIEW_COMMANDS_TRPC = {
  open: { contract: PREVIEW_CONTRACTS.open, handler: open },
  run: { contract: PREVIEW_CONTRACTS.run, handler: run },
} as const

export const PREVIEW_PLAIN_FAMILY = definePlainFamily({
  family: 'previews',
  service: (state: FamilyState) => state.previews,
  commands: PREVIEW_COMMANDS_TRPC,
})
