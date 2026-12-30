/**
 * PLAN MODE ACROSS THE DRIVERS (POD-120).
 *
 * Every program has a plan mode of its own and each ends it differently. Claude asks: its
 * `ExitPlanMode` tool waits for a verdict, and the driver answers that ask. The others do not.
 * Codex, OpenCode, Cursor, Grok and Antigravity write the plan as the turn's result and stop;
 * their own screens then offer to build it. For those the driver raises the same ask itself at
 * the end of the turn ({@link planAtTurnEnd}), and an approval is an ordinary turn
 * ({@link APPROVED_PLAN_PROMPT}) sent with plan mode off, which is what Codex's own screen does.
 *
 * `auto` skips the ask: the driver ends plan mode and starts the work. Only for a turn that
 * reads as a finished plan: a turn that ended on a question is the person's to answer.
 */
import type { PlanMode, PlanModeChoice, SessionId } from '@podium/model'
import { PlanApprovalAnswer } from '@podium/protocol'
import type { InteractionAnswerOutcome, PendingInteraction } from '../interactions.js'

/** Where a driver keeps a session's plan mode, so an adopted session goes on planning. */
export interface PlanModePort {
  /** What was last chosen; undefined when nobody ever chose. */
  planMode(sessionId: SessionId): PlanModeChoice | undefined
  setPlanMode(sessionId: SessionId, planMode: PlanModeChoice): void
}

/** The turn an approved plan starts, in the words of Codex's own approval. */
export const APPROVED_PLAN_PROMPT = 'Implement the plan.'

/** Shorter final text is a reply, not a plan. */
const PLAN_MIN_CHARS = 80

/**
 * Whether a planning turn's final text is a plan to decide on. A turn that ends on a question is
 * the agent asking, and a line or two is an answer; neither is offered for approval.
 */
export function readsAsPlan(text: string | undefined): text is string {
  const trimmed = text?.trim() ?? ''
  if (trimmed.length < PLAN_MIN_CHARS) return false
  const last =
    trimmed
      .split('\n')
      .at(-1)
      ?.replace(/[\s*_`)]+$/, '') ?? ''
  return !last.endsWith('?')
}

/** What a planning turn that ended well leads to. */
export function planAtTurnEnd(
  mode: PlanMode | undefined,
  plan: string | undefined,
): { next: 'ask'; plan: string } | { next: 'start' } | undefined {
  if (mode === undefined || plan === undefined || plan.trim() === '') return undefined
  return mode === 'auto' ? { next: 'start' } : { next: 'ask', plan }
}

export function planApproval(input: {
  id: string
  sessionId: SessionId
  plan: string
  askedAt: string
  autoAcceptOffered?: boolean
  source: PendingInteraction['source']
}): PendingInteraction {
  return {
    id: input.id,
    sessionId: input.sessionId,
    kind: 'plan-approval',
    payload: { v: 1, plan: input.plan, autoAcceptOffered: input.autoAcceptOffered ?? false },
    askedAt: input.askedAt,
    source: input.source,
    answerable: 'structured',
  }
}

export type PlanVerdict =
  | { approved: true; autoAcceptEdits: boolean }
  | { approved: false; feedback: string | undefined }

/** The person's verdict, or undefined for an answer of another shape. */
export function planVerdict(answer: unknown): PlanVerdict | undefined {
  const raw = typeof answer === 'object' && answer !== null ? answer : {}
  const parsed = PlanApprovalAnswer.safeParse({ ...raw, kind: 'plan-approval' })
  if (!parsed.success) return undefined
  return parsed.data.decision === 'approve'
    ? { approved: true, autoAcceptEdits: parsed.data.autoAcceptEdits === true }
    : { approved: false, feedback: parsed.data.feedback?.trim() || undefined }
}

/**
 * What the session's state says while a plan waits: one line for the badge and the attention
 * surfaces, and that the wait is a plan to approve, not a question to answer.
 */
export const PLAN_READY = { summary: 'The plan is ready for you', plan: true } as const

/**
 * A session's plan mode as its driver starts. The kept choice wins: a relaunch carries the
 * posture of the first launch, and the plan may have been approved since.
 */
export function planChoiceAtStart(
  port: PlanModePort | undefined,
  sessionId: SessionId,
  launched: PlanMode | undefined,
): PlanModeChoice | undefined {
  const kept = port?.planMode(sessionId)
  if (kept !== undefined) return kept
  if (launched) port?.setPlanMode(sessionId, launched)
  return launched
}

export interface PlanGateDeps {
  sessionId: SessionId
  port: PlanModePort | undefined
  /** What the launch asked for, unless the port kept a later choice. */
  initial: PlanMode | undefined
  now(): string
  mintId(): string
  source: PendingInteraction['source']
  /** Open the ask on the driver's own list and stream. */
  raise(interaction: PendingInteraction): void
  /** Close it there. */
  settle(id: string, by: 'policy' | 'agent' | 'human'): void
  /** Start a turn now. Rejects when it did not start. */
  send(text: string): Promise<void>
}

/**
 * THE PLAN'S VERDICT, FOR A PROGRAM THAT DOES NOT ASK FOR ONE (POD-120): one per session of a
 * driver whose program writes the plan and stops. It holds the session's plan mode, raises the
 * ask at the end of a planning turn, and turns the answer into the next turn.
 */
export class PlanGate {
  private choice: PlanModeChoice | undefined
  private open: string | undefined
  private answering = false

  constructor(private readonly deps: PlanGateDeps) {
    this.choice = planChoiceAtStart(deps.port, deps.sessionId, deps.initial)
  }

  /** What the person last chose; undefined when nobody ever did. */
  get chosen(): PlanModeChoice | undefined {
    return this.choice
  }

  /** The mode the next turn plans in; undefined when it does not plan. */
  get mode(): PlanMode | undefined {
    return this.choice === 'off' ? undefined : this.choice
  }

  set(choice: PlanModeChoice): void {
    this.choice = choice
    this.deps.port?.setPlanMode(this.deps.sessionId, choice)
  }

  owns(id: string): boolean {
    return this.open === id
  }

  /** Call once a turn that ended well is closed. True: the ask or the next turn has the session,
   *  so the driver sends nothing of its own. */
  turnEnded(plan: string | undefined): boolean {
    const end = planAtTurnEnd(this.mode, plan)
    if (!end || plan === undefined || this.open !== undefined) return false
    if (end.next === 'ask') this.ask(plan)
    else this.start().catch(() => this.ask(plan))
    return true
  }

  async answer(
    id: string,
    answer: unknown,
    by: 'policy' | 'agent' | 'human',
  ): Promise<InteractionAnswerOutcome> {
    if (this.open !== id || this.answering) return { ok: false, reason: 'already-answered' }
    const verdict = planVerdict(answer)
    if (!verdict) {
      return {
        ok: false,
        reason: 'not-yet-supported',
        detail: 'approve the plan, or say what to change',
      }
    }
    this.answering = true
    try {
      if (verdict.approved) await this.start()
      else if (verdict.feedback) await this.deps.send(verdict.feedback)
    } catch (error) {
      // Nothing started: the card stays, and so does plan mode.
      return { ok: false, reason: 'delivery-failed', detail: String(error) }
    } finally {
      this.answering = false
    }
    this.open = undefined
    this.deps.settle(id, by)
    return { ok: true }
  }

  private ask(plan: string): void {
    const id = this.deps.mintId()
    this.open = id
    this.deps.raise(
      planApproval({
        id,
        sessionId: this.deps.sessionId,
        plan,
        askedAt: this.deps.now(),
        source: this.deps.source,
      }),
    )
  }

  /** Plan mode off, then the work. A start that fails leaves the session planning. */
  private async start(): Promise<void> {
    const planned = this.choice
    this.set('off')
    try {
      await this.deps.send(APPROVED_PLAN_PROMPT)
    } catch (error) {
      if (planned) this.set(planned)
      throw error
    }
  }
}
