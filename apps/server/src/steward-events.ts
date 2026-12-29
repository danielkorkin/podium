/** THE EVENT LOG AS ITS READERS SEE IT: the steward's rules and the monitors' sources. */

/** One row read back from the durable event log (`podium_events`). */
export interface StewardEvent {
  id: number
  ts: string
  kind: string
  subject: string
  repoPath: string | null
  payload: unknown
}
type CausalPhasePayload = {
  phase?: string
  verdict?: string
  transitionId?: string
  transitionKind?: string
  provenance?: string
  observerGeneration?: number
  providerCursor?: { segmentId?: string; components?: Record<string, number> }
  turnEpoch?: number
  priorPhase?: string
  nextPhase?: string
}

/** Fully legacy rows remain routable until a v1 checkpoint exists. Once a row
 * carries any causal field, however, it must prove one accepted live terminal
 * edge; partial/bootstrap/replay/same-phase shapes fail closed. */
export function isAcceptedLiveTerminalEvent(e: StewardEvent): boolean {
  if (e.kind !== 'session.phase') return false
  const p = (e.payload ?? {}) as CausalPhasePayload
  const causal =
    p.transitionId !== undefined ||
    p.provenance !== undefined ||
    p.observerGeneration !== undefined ||
    p.providerCursor !== undefined ||
    p.turnEpoch !== undefined
  if (!causal) return true
  const terminal = (p.phase === 'idle' && p.verdict === 'done') || p.phase === 'errored'
  return (
    terminal &&
    p.provenance === 'live' &&
    (p.transitionKind === 'turn_terminal' || p.transitionKind === 'subagent_bookkeeping') &&
    typeof p.transitionId === 'string' &&
    p.transitionId.length > 0 &&
    Number.isInteger(p.observerGeneration) &&
    (p.observerGeneration ?? 0) > 0 &&
    Number.isInteger(p.turnEpoch) &&
    (p.turnEpoch ?? 0) > 0 &&
    typeof p.providerCursor?.segmentId === 'string' &&
    p.priorPhase !== p.nextPhase &&
    p.nextPhase === p.phase
  )
}
