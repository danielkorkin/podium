/**
 * Where a session's stored chat begins. On its own, because both planes read it: the daemon's
 * history frames (`chat-history.ts`, never in the browser barrel) and the `transcript.older`
 * machine query, which that barrel carries.
 */
import { z } from 'zod'

/**
 * The session's lowest stored item: the history ends just before it. Found in the source by its
 * key; when the source names it differently (a codex rollout records no id for a message or a
 * thought), by its content fingerprint (`itemFingerprint` of the harness's read-on) and time.
 */
export const ChatHistoryJoin = z.object({
  key: z.string().min(1).max(512),
  seq: z.number().int(),
  fingerprint: z.string().min(1).max(512).optional(),
  /** The item's own time (ISO 8601), when it has one. */
  ts: z.string().min(1).max(64).optional(),
})
export type ChatHistoryJoin = z.infer<typeof ChatHistoryJoin>
