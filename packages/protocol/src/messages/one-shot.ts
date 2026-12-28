import { z } from 'zod'

// One tool-less turn of an agent program on the login it holds on its machine (credential
// management §9, `harness-one-shot`), as the machine query `harness.one-shot`. The answer
// carries the model's text or a sentence saying why there is none, never credential material.

/** server -> daemon. */
export const HarnessOneShotRequest = z.object({
  harness: z.string().max(64),
  /** `auto`: the program's own small model. */
  model: z.string().max(4096),
  system: z.string(),
  prompt: z.string(),
  effort: z.enum(['low', 'medium', 'high']),
})
export type HarnessOneShotRequest = z.infer<typeof HarnessOneShotRequest>

/** daemon -> server. A failure of the turn itself is `ok: false`. */
export const HarnessOneShotAnswer = z.object({
  ok: z.boolean(),
  text: z.string().optional(),
  error: z.string().optional(),
})
export type HarnessOneShotAnswer = z.infer<typeof HarnessOneShotAnswer>
