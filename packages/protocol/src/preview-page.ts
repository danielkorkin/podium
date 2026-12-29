/**
 * POINTING AT A PART OF A PREVIEWED APP (POD-9): what Podium asks the page in the frame, and what
 * the page may answer.
 *
 * The preview listener puts a small script into the app's pages
 * (`apps/server/src/modules/preview/page-script.ts`). It only answers: the person points and
 * clicks on a layer of Podium's over the frame, and Podium asks what is at that place.
 *
 * THE APP CAN FORGE EVERY ANSWER, because its own scripts run in the same page. So an answer is
 * data of a stranger: a string of a limited length, read only while Podium waits for that very
 * question, shown to the person as plain text, and sent by nothing but the person's own press.
 */
import { z } from 'zod'

/** Answered by the preview listener itself; no app sees a request for it. */
export const PREVIEW_PAGE_SCRIPT_PATH = '/__podium/pick.js'

/** What the page may say about itself, in characters. The script cuts, Podium refuses. */
export const PREVIEW_PAGE_LIMITS = {
  selector: 300,
  text: 500,
  path: 300,
  source: 300,
  /** The picture as a `data:` address: about 2 MB of PNG. */
  picture: 2_800_000,
} as const
/** The most pixels a picture has on one side. */
export const PREVIEW_PICTURE_MAX_SIDE = 2_000

/** `id` comes back with the answer. Places are CSS pixels from the frame's top left corner. */
export type PreviewPageQuestion = { readonly podium: 'preview'; readonly id: string } & (
  | { readonly ask: 'at' | 'pick'; readonly x: number; readonly y: number }
  /** Of the element picked last. */
  | { readonly ask: 'picture' }
  /** The person turned the wheel over Podium's layer. */
  | {
      readonly ask: 'scroll'
      readonly x: number
      readonly y: number
      readonly dx: number
      readonly dy: number
    }
)

const place = z.number().finite().min(-1_000_000).max(1_000_000)
export const PreviewElement = z.object({
  x: place,
  y: place,
  width: place.min(0),
  height: place.min(0),
  selector: z.string().max(PREVIEW_PAGE_LIMITS.selector),
  text: z.string().max(PREVIEW_PAGE_LIMITS.text),
  path: z.string().max(PREVIEW_PAGE_LIMITS.path),
  source: z.string().max(PREVIEW_PAGE_LIMITS.source).optional(),
})
export type PreviewElement = z.infer<typeof PreviewElement>

const PreviewPageAnswer = z.object({
  podium: z.literal('preview'),
  id: z.string().max(64),
  /** Null: nothing is there. */
  element: PreviewElement.nullish(),
  /** Null: the page could not draw it. */
  picture: z.string().max(PREVIEW_PAGE_LIMITS.picture).nullish(),
})
export type PreviewPageAnswer = z.infer<typeof PreviewPageAnswer>

/** Room for the JSON around the longest picture. */
const MAX_ANSWER_CHARS = PREVIEW_PAGE_LIMITS.picture + 8_000

/** An answer in its shape, or undefined. Only a string has a size that can be checked first. */
export function readPreviewPageAnswer(data: unknown): PreviewPageAnswer | undefined {
  if (typeof data !== 'string' || data.length > MAX_ANSWER_CHARS) return undefined
  try {
    const answer = PreviewPageAnswer.safeParse(JSON.parse(data))
    return answer.success ? answer.data : undefined
  } catch {
    return undefined
  }
}
