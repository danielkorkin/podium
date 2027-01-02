/**
 * A PLAN'S VERDICT, GIVEN ON THE PROGRAM'S OWN SCREEN (POD-283).
 *
 * A program in a terminal takes the verdict on its plan nowhere but on its screen. Claude draws a
 * dialog and ignores a hook that says yes (measured, 2.1.358); Codex asks once the turn ended;
 * Antigravity and OpenCode ask nothing, and leave plan mode by a key. So the driver reads the
 * screen, raises the plan as an ask it can answer itself, and answers it with the keys the screen
 * names. Every step is checked on the screen before the next, and a verdict the screen does not
 * confirm is `delivery-failed`: the ask stays open and nobody is told a plan was approved.
 *
 * What cannot be read is not raised. The session's state then shows the plan as one to answer in
 * the terminal, as for a program without a {@link TerminalPlanSpec}.
 */
import { randomUUID } from 'node:crypto'
import type { PlanMode, PlanModeChoice, SessionId } from '@podium/model'
import { terminalPlanAskId } from '@podium/model/pending-interaction'
import type { PlanScreen, PlanWorkMode } from '../../../agent-state/types.js'
import type { TerminalPlanSpec } from '../../../manifest.js'
import type { InteractionAnswerOutcome, PendingInteraction } from '../../interactions.js'
import {
  APPROVED_PLAN_PROMPT,
  type PlanModePort,
  planApproval,
  planChoiceAtStart,
  planVerdict,
  readsAsPlan,
} from '../plan-mode.js'

/** How long a dialog, or a turn's last words, may take to show. */
const FIND_MS = 4_000
/** How long the screen may take to follow a key. */
const FOLLOW_MS = 5_000
/** How long a screen in the middle of a repaint may stay unreadable. */
const LOOK_MS = 1_500
const STEP_MS = 150
const SETTLE_MS = 300
/** More modes than any program has; a cycle that never ends is given up. */
const MODE_STEPS = 12

const KEEP_PLANNING = 'The user does not want to start yet. Keep planning.'

type By = 'policy' | 'agent' | 'human'

export interface TerminalPlansDeps {
  sessionId: SessionId
  spec: TerminalPlanSpec
  port: PlanModePort | undefined
  /** The session still has its process and its terminal. */
  alive(): boolean
  /** No turn runs. */
  idle(): boolean
  now(): number
  sleep(ms: number): Promise<void>
  readScreen(): Promise<PlanScreen | undefined>
  write(keys: string): void
  /** Typed as one paste, with nothing in it that could be a key. */
  paste(text: string): void
  /** What the agent wrote since the person's last message: a plan marked as one, and its last
   *  words. */
  written(): Promise<{ plan?: string | undefined; words?: string | undefined }>
  /** Start a turn. Rejects when it did not start. */
  send(text: string): Promise<void>
  raise(interaction: PendingInteraction): void
  settle(id: string, by: By): void
}

/** What an attempt came to. `gone`: the program no longer asks. */
type Attempt = { done: true } | { gone: true } | { failed: string }

const DONE: Attempt = { done: true }
const GONE: Attempt = { gone: true }

/** The modes to work in, best first: never one that asks less than the person chose. */
const PREFERENCE: Readonly<Record<PlanWorkMode, readonly PlanWorkMode[]>> = {
  ask: ['ask'],
  edits: ['edits', 'ask'],
  auto: ['auto', 'edits', 'ask'],
}

/** How a session started in this posture works once it stops planning. */
export function planWorkMode(mode: string | { native: string } | undefined): PlanWorkMode {
  if (mode === 'autonomous') return 'auto'
  if (typeof mode !== 'object') return 'ask'
  if (/^accept-?edits$/i.test(mode.native)) return 'edits'
  return /^(?:auto|bypassPermissions|dontAsk|always-proceed)$/.test(mode.native) ? 'auto' : 'ask'
}

/** `<proposed_plan>` is how Codex marks the plan inside its answer. */
function planIn(text: string): string {
  return /<proposed_plan>\s*([\s\S]*?)\s*<\/proposed_plan>/.exec(text)?.[1] ?? text
}

export class TerminalPlans {
  private open: { id: string; dismissed: boolean } | undefined
  private answering = false
  private work: PlanWorkMode = 'ask'
  /** One search at a time: a newer one, or the session's end, stops the last. */
  private search = 0
  private checking = false

  constructor(private readonly deps: TerminalPlansDeps) {}

  /** The session was launched here, so its posture is known. An adopted one works as `ask`. */
  launched(mode: string | { native: string } | undefined, plan: PlanMode | undefined): void {
    this.work = planWorkMode(mode)
    planChoiceAtStart(this.deps.port, this.deps.sessionId, plan)
  }

  owns(id: string): boolean {
    return this.open?.id === id
  }

  /** A plan has the keys: a notice that names no tool is about it. */
  get waiting(): boolean {
    return this.open !== undefined || this.answering
  }

  /** A hook post, before the observers fold it. */
  onHook(payload: unknown): void {
    const plan = this.deps.spec.fromHook?.(payload)
    if (!plan) return
    // It asks again, so the last plan has its verdict.
    if (!this.answering) this.close('human')
    void this.find(async () => plan)
  }

  /** A turn that ended well: a program without a plan hook may have written its plan. */
  turnEnded(): void {
    if (this.deps.spec.ready !== 'hook') void this.find(() => this.written())
    else if (!this.waiting) void this.noticeLeft()
  }

  /** A turn started, so nobody waits for a verdict on the last turn's plan. */
  turnStarted(): void {
    if (this.deps.spec.ready !== 'turn-end') {
      this.screenChanged()
      return
    }
    this.search += 1
    if (!this.answering) this.close('human')
  }

  /** The session was adopted: a plan may have been waiting since before. */
  adopted(): void {
    if (this.deps.spec.ready === 'hook') {
      // Its card of before still works (`answer`). Only a plan nobody waits for needs finding.
      if (this.choice() === 'auto') void this.find(async () => undefined)
    } else void this.find(async () => (this.deps.idle() ? await this.written() : undefined))
  }

  /** The screen moved, or the session did: a person may have answered in the terminal. */
  screenChanged(): void {
    if (!this.open || this.answering || this.checking) return
    this.checking = true
    void this.checkAnswered().finally(() => {
      this.checking = false
    })
  }

  dispose(): void {
    this.search += 1
    this.open = undefined
  }

  async answer(id: string, answer: unknown, by: By): Promise<InteractionAnswerOutcome> {
    // A dialog is one at a time, so the card of a daemon that restarted still names this one.
    if (!this.owns(id) && (this.open || this.deps.spec.ready === 'turn-end'))
      return { ok: false, reason: 'expired' }
    if (this.answering)
      return { ok: false, reason: 'delivery-failed', detail: 'another answer is on its way' }
    const verdict = planVerdict(answer)
    if (!verdict) {
      return {
        ok: false,
        reason: 'not-yet-supported',
        detail: 'approve the plan, or say what to change',
      }
    }
    this.search += 1
    this.answering = true
    let attempt: Attempt
    try {
      attempt = verdict.approved
        ? await this.approve(verdict.autoAcceptEdits ? 'edits' : this.work)
        : await this.revise(verdict.feedback)
    } catch (error) {
      attempt = { failed: String(error) }
    } finally {
      this.answering = false
    }
    if ('failed' in attempt) return { ok: false, reason: 'delivery-failed', detail: attempt.failed }
    this.open = undefined
    if ('gone' in attempt) {
      this.deps.settle(id, 'human')
      return { ok: false, reason: 'already-answered' }
    }
    this.deps.settle(id, by)
    return { ok: true }
  }

  private choice(): PlanModeChoice | undefined {
    return this.deps.port?.planMode(this.deps.sessionId)
  }

  private close(by: By): void {
    const open = this.open
    if (!open) return
    this.open = undefined
    this.deps.settle(open.id, by)
  }

  /** The plan among the turn's last words, when there is one. */
  private async written(): Promise<string | undefined> {
    const { plan: marked, words } = await this.deps.written()
    // Marked as a plan, it is one, also where the agent's last words ask something about it.
    if (marked !== undefined) return marked
    if (words === undefined) return undefined
    const plan = planIn(words)
    return this.deps.spec.ready === 'dialog' || readsAsPlan(plan) ? plan : undefined
  }

  private async find(plan: () => Promise<string | undefined>): Promise<void> {
    this.search += 1
    const search = this.search
    const current = (): boolean => search === this.search && this.deps.alive() && !this.answering
    const until = this.deps.now() + FIND_MS
    for (;;) {
      const screen = await this.deps.readScreen()
      if (!current()) return
      if (screen && !screen.planning && this.deps.spec.ready !== 'hook') {
        this.leftPlanMode()
        return
      }
      if (screen && this.asks(screen)) {
        const auto = this.choice() === 'auto'
        const text = await plan()
        if (!current()) return
        if (text !== undefined || (auto && screen.dialog)) {
          if (auto && (await this.start())) return
          if (text !== undefined) this.raise(text, screen)
          return
        }
      }
      if (this.deps.now() >= until) return
      await this.deps.sleep(STEP_MS)
      if (!current()) return
    }
  }

  /** The screen takes a verdict now. */
  private asks(screen: PlanScreen): boolean {
    return this.deps.spec.ready === 'turn-end'
      ? screen.planning && screen.nextModeKey !== undefined
      : screen.dialog !== undefined
  }

  /** "Plan, then build". False: the plan waits for a person after all. */
  private async start(): Promise<boolean> {
    this.answering = true
    try {
      return !('failed' in (await this.approve(this.work)))
    } catch {
      return false
    } finally {
      this.answering = false
    }
  }

  private raise(plan: string, screen: PlanScreen): void {
    this.close('human')
    const id = terminalPlanAskId(randomUUID())
    this.open = { id, dismissed: false }
    this.deps.raise(
      planApproval({
        id,
        sessionId: this.deps.sessionId,
        plan,
        askedAt: new Date(this.deps.now()).toISOString(),
        // Worth offering only where the work would otherwise ask before each edit.
        autoAcceptOffered:
          this.work === 'ask' &&
          screen.dialog?.approve.some((row) => row.mode === 'edits') === true,
        source: 'protocol',
      }),
    )
  }

  private answeredOn(screen: PlanScreen | undefined): screen is PlanScreen {
    return screen !== undefined && !this.open?.dismissed && !this.asks(screen)
  }

  private async checkAnswered(): Promise<void> {
    const id = this.open?.id
    // Twice: a screen between two frames may show neither the question nor what follows it.
    for (let look = 0; look < 2; look++) {
      await this.deps.sleep(SETTLE_MS)
      const screen = await this.deps.readScreen()
      if (this.open?.id !== id || this.answering || !this.deps.alive()) return
      if (!this.answeredOn(screen)) return
      if (look === 0) continue
      if (!screen.planning) this.leftPlanMode()
      this.close('human')
    }
  }

  /** A person may leave plan mode with a key: a later plan is then not approved by itself. */
  private async noticeLeft(): Promise<void> {
    const screen = await this.deps.readScreen()
    if (this.deps.alive() && !this.waiting && screen && !screen.planning) this.leftPlanMode()
  }

  private leftPlanMode(): void {
    const choice = this.choice()
    if (choice !== undefined && choice !== 'off')
      this.deps.port?.setPlanMode(this.deps.sessionId, 'off')
  }

  private async approve(want: PlanWorkMode): Promise<Attempt> {
    const screen = await this.look()
    if (!screen) return { failed: 'the session’s screen does not show its plan right now' }
    if (screen.dialog) {
      const rows = screen.dialog.approve
      const row = PREFERENCE[want]
        .map((mode) => rows.find((candidate) => candidate.mode === mode))
        .find((found) => found !== undefined)
      if (!row) return { failed: 'the agent does not offer to start in this session’s mode' }
      this.deps.write(row.key)
      if (!(await this.follow((now) => !now.dialog)))
        return { failed: 'the agent did not take the approval' }
      this.leftPlanMode()
      return DONE
    }
    if (this.deps.spec.ready !== 'turn-end') return GONE
    // From here the screen no longer shows a plan, and a start that fails can be tried again.
    if (this.open) this.open.dismissed = true
    const failed = await this.leavePlanning(screen, want)
    if (failed) return { failed }
    await this.deps.send(APPROVED_PLAN_PROMPT)
    this.leftPlanMode()
    return DONE
  }

  /** Press the mode key until the session works in the best mode its cycle has. */
  private async leavePlanning(from: PlanScreen, want: PlanWorkMode): Promise<string | undefined> {
    let screen = from
    let target: PlanWorkMode | undefined = PREFERENCE[want][0]
    const seen = new Set<PlanScreen['mode']>()
    for (let step = 0; step < MODE_STEPS; step++) {
      if (!screen.planning) {
        // A program with one way to work says no mode.
        if (screen.mode === undefined || screen.mode === target) return undefined
        seen.add(screen.mode)
      } else if (seen.size > 0) {
        target = PREFERENCE[want].find((mode) => seen.has(mode))
        if (!target) break
      }
      if (!screen.nextModeKey) break
      const before = screen
      this.deps.write(screen.nextModeKey)
      const next = await this.follow(
        (now) => now.planning !== before.planning || now.mode !== before.mode,
      )
      if (!next) break
      screen = next
    }
    return 'the agent did not leave plan mode'
  }

  private async revise(feedback: string | undefined): Promise<Attempt> {
    const screen = await this.look()
    if (!screen) return { failed: 'the session’s screen does not show its plan right now' }
    const row = screen.dialog?.revise
    if (!screen.dialog) {
      if (this.deps.spec.ready !== 'turn-end' && !this.open?.dismissed) return GONE
    } else if (!row) {
      return { failed: 'the agent does not offer to change the plan' }
    } else if (row.takesText) {
      return await this.typeReason(row, feedback ?? KEEP_PLANNING)
    } else {
      // The dialog goes first and the words follow, so a send that fails can be tried again.
      if (this.open) this.open.dismissed = true
      this.deps.write(row.key)
      if (!(await this.follow((now) => !now.dialog)))
        return { failed: 'the agent did not take the answer' }
    }
    if (feedback) await this.deps.send(feedback)
    return DONE
  }

  private async typeReason(
    row: NonNullable<NonNullable<PlanScreen['dialog']>['revise']>,
    reason: string,
  ): Promise<Attempt> {
    if (row.text) return { failed: 'somebody is typing an answer in the terminal' }
    if (!row.selected) {
      this.deps.write(row.key)
      if (!(await this.follow((now) => now.dialog?.revise?.selected === true)))
        return { failed: 'the agent did not open its answer row' }
    }
    this.deps.paste(reason)
    if (!(await this.follow((now) => (now.dialog?.revise?.text ?? '') !== '')))
      return { failed: 'the agent did not take the words' }
    this.deps.write('\r')
    return (await this.follow((now) => !now.dialog))
      ? DONE
      : { failed: 'the agent did not take the answer' }
  }

  /** The screen, once it can be read. */
  private look(): Promise<PlanScreen | undefined> {
    return this.follow(() => true, LOOK_MS)
  }

  /** The first screen that is `as` expected, or undefined when none came in time. */
  private async follow(
    as: (screen: PlanScreen) => boolean,
    within = FOLLOW_MS,
  ): Promise<PlanScreen | undefined> {
    const until = this.deps.now() + within
    for (;;) {
      if (!this.deps.alive()) return undefined
      const screen = await this.deps.readScreen()
      if (screen && as(screen)) return screen
      if (this.deps.now() >= until) return undefined
      await this.deps.sleep(STEP_MS)
    }
  }
}
