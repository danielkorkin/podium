/**
 * STAND-IN, to delete when Apple push from the server (POD-177) lands: `@podium/model` then
 * exports `AllWorkProps` and `ALL_WORK_WIDGET`, the contract the server sends. Import those
 * instead and remove this file. Never add a field here that the model's type lacks.
 */
export const ALL_WORK_WIDGET = 'AllWork'

export interface AllWorkProps {
  v: 1
  /** Which server the card belongs to. */
  serverId: string
  working: number
  waiting: number
  /** The one that has waited longest. `title` and `text` are null on a private phone. */
  needs: {
    /** What to open: exactly one of the two is set. */
    sessionId: string | null
    issueId: string | null
    title: string | null
    kind: 'question' | 'approval' | 'permission' | 'error' | 'offer' | 'other'
    /** What it asks, in one line. */
    text: string | null
    /** When the wait began (ISO); null when that is not known. */
    since: string | null
  } | null
  /** The task `needs` belongs to, or else that of the most recently active agent. */
  top: {
    issueId: string
    ref: string | null
    title: string | null
    done: number
    waiting: number
    working: number
    total: number
  } | null
  updatedAt: string
}
