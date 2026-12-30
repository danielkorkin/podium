/**
 * AWAY MODE'S CHOICES (POD-121, POD-156; docs/design/POD-149-overseer.md §2): whether the person is
 * away, and what happens to a prompt or an offer meanwhile.
 *
 * PERSONAL, like auto-continue: they govern the person's OWN sessions. On until they turn it off.
 *
 * A prompt can be of two kinds: a permission that pushes is `permissions` and `hardToUndo`. The
 * more careful choice of the two counts, so nothing a person holds is ever decided by another.
 * Payments and sign-ins are in no kind: they always wait for the person.
 */
import { z } from 'zod'

export const AWAY_PROMPT_KINDS = [
  /** Questions with options. One with nothing to accept goes to the overseer instead. */
  'questions',
  'plans',
  /** Allowed once, never for always. */
  'permissions',
  'offers',
  /** A permission or an offer that merges, pushes, publishes, deploys or deletes, or may. */
  'hardToUndo',
] as const
export type AwayPromptKind = (typeof AWAY_PROMPT_KINDS)[number]

/** From the least careful to the most: Podium accepts, the overseer decides, the person does. */
export const AWAY_CHOICES = ['accept', 'overseer', 'hold'] as const
export const AwayChoice = z.enum(AWAY_CHOICES)
export type AwayChoice = z.infer<typeof AwayChoice>

export const AwayPolicy = z.object({
  questions: AwayChoice.default('accept'),
  plans: AwayChoice.default('accept'),
  permissions: AwayChoice.default('accept'),
  offers: AwayChoice.default('accept'),
  hardToUndo: AwayChoice.default('overseer'),
})
export type AwayPolicy = z.infer<typeof AwayPolicy>

export const MAX_AWAY_INSTRUCTIONS = 4_000
const Instructions = z.string().max(MAX_AWAY_INSTRUCTIONS).default('')

/**
 * What the person chose while leaving, for this time away only. A client writes it in the SAME
 * edit that turns away mode on; the server removes it when they are back.
 */
export const AwayThisTime = z.object({
  /** The kinds that differ from {@link AwayPolicy} this time. */
  policy: z.record(z.enum(AWAY_PROMPT_KINDS), AwayChoice).default({}),
  instructions: Instructions,
  /** When away mode ends by itself: an absolute time, or empty for until they turn it off. */
  until: z.union([z.literal(''), z.string().max(64).datetime()]).default(''),
})
export type AwayThisTime = z.infer<typeof AwayThisTime>

/** How far ahead {@link AwayThisTime} `until` is accepted. */
export const AWAY_UNTIL_MAX_MS = 30 * 24 * 60 * 60_000

export const AWAY_NOTE_MAX_CHARS = 8_000
export const AwayPreferences = z.object({
  /** The server answers prompts by the policy, and an overseer keeps idle sessions going. */
  enabled: z.boolean().default(false),
  policy: AwayPolicy.default({}),
  /** The person's standing words to every overseer. */
  instructions: Instructions,
  thisTime: AwayThisTime.default({}),
  /** What the person wrote for their next overseer while none could hear it; its run takes it
   *  (POD-163). Written by `overseer.write`, never edited in the settings. */
  note: z.string().max(AWAY_NOTE_MAX_CHARS).default(''),
})
export type AwayPreferences = z.infer<typeof AwayPreferences>
