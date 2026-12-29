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
  /** The one that has waited longest. */
  needs: {
    sessionId: string
    title: string | null
    kind: 'question' | 'approval' | 'permission' | 'error' | 'offer'
  } | null
  /** The task of the most recently active working session, with its finished steps. */
  top: {
    issueId: string
    ref: string | null
    title: string | null
    done: number
    total: number
  } | null
  updatedAt: string
}
