/**
 * AN EFFECT RECORD CREATED ONCE, however often it is sent (POD-179).
 *
 * The phone holds an answer or a merge for a few seconds and may have to repeat it: the reply was
 * lost, or the app was closed while it was on its way. The caller keeps one id and passes it on
 * every attempt. The write's id is derived from it, so the server answers a repeat from the
 * first one's receipt. Receipts are not kept forever; after that the record itself is still there
 * and the server refuses a second one under its id with a bare `conflict`, which means the same:
 * it has it. Proven against the server in `apps/server/src/modules/effects/submit-once.test.ts`.
 */
import { SyncSubmitRefusedError, type SyncSubmitTransport, submitNow } from '@podium/protocol'
import type { EffectCreateInput } from './spawn-agent'

export async function createEffectOnce(
  transport: SyncSubmitTransport,
  effect: EffectCreateInput,
  options: { readonly action: string },
): Promise<string> {
  try {
    await submitNow(transport, 'effects.create', effect, {
      mutationId: `mut_${effect.id}`,
      action: options.action,
    })
  } catch (error) {
    if (!alreadyHeld(error)) throw error
  }
  return effect.id
}

const alreadyHeld = (error: unknown): boolean =>
  error instanceof SyncSubmitRefusedError &&
  error.refusal.kind === 'conflict' &&
  (error.refusal as { message?: string }).message === undefined
