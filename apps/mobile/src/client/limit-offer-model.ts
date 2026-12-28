/**
 * THE OFFER OF A SESSION WHOSE PLAN IS USED UP (POD-20), on the phone (POD-52): one opening's view
 * model, as the web's `limit-offer-model.ts`.
 *
 * The offer is a one-off server answer (`sessions.limitOffer`), read when the card opens and again
 * when a record it depends on changes ({@link limitOfferTrigger}) or once when the answer asks for
 * it (`readAgainInMs`); it never polls. Which ways on
 * there are is the server's to say: nothing here judges a credential or a quota.
 */

import { here } from '@podium/client-graph/lookup'
import type { MobxPool } from '@podium/client-graph/pool'
import type {
  LimitOffer,
  SessionContinueAfterLimitInput,
  SessionContinueAfterLimitOutput,
} from '@podium/commands'
import { type SessionId, usageLimitStop } from '@podium/model'
import { action, observable, observableRef } from 'mobx'

export type LimitChoice = SessionContinueAfterLimitInput['choice']

/** The two routes it asks, so a test needs no client. */
export interface LimitOfferPort {
  read(sessionId: SessionId): Promise<LimitOffer | null>
  choose(input: SessionContinueAfterLimitInput): Promise<SessionContinueAfterLimitOutput>
}

export class LimitOfferModel {
  /** `null`: there is none. Undefined until it was read once. */
  @observableRef accessor offer: LimitOffer | null | undefined = undefined
  @observable accessor busy = false
  @observable accessor error: string | undefined = undefined
  /** Only the newest read answers. */
  private reads = 0

  constructor(
    private readonly port: LimitOfferPort,
    private readonly sessionId: SessionId,
  ) {}

  async load(): Promise<void> {
    const read = ++this.reads
    try {
      const offer = await this.port.read(this.sessionId)
      if (read === this.reads) this.show(offer)
    } catch {
      // Offline, or another person's session: no offer to make. One already on screen stays: a
      // phone loses its connection often, and hiding the card would hide why a choice failed too.
      // The server refuses a choice for a stop that has passed.
      if (read === this.reads && !this.offer) this.show(null)
    }
  }

  /** Do `choice` for the stop on screen; the offer read after it says what came of it. */
  async choose(choice: LimitChoice): Promise<void> {
    const stop = this.offer?.stop
    if (stop === undefined || this.busy) return
    this.start()
    let failed: string | undefined
    try {
      await this.port.choose({ sessionId: this.sessionId, stop, choice })
    } catch (error) {
      failed = error instanceof Error ? error.message : String(error)
    }
    await this.load()
    this.end(failed)
  }

  @action private show(offer: LimitOffer | null): void {
    this.offer = offer
  }
  @action private start(): void {
    this.busy = true
    this.error = undefined
  }
  @action private end(error: string | undefined): void {
    this.busy = false
    this.error = error
  }
}

/** What the offer depends on, as one value: it is read again when this changes. */
export function limitOfferTrigger(
  pool: MobxPool,
  sessionId: SessionId,
  next: SessionId | undefined,
): string {
  const session = here(pool.model('session', sessionId))
  const started = next === undefined ? undefined : here(pool.model('session', next))
  // The text too: a later one can bring the reset, and the wait with it.
  const stop = usageLimitStop(session?.agentState)
  return [stop?.since, stop?.text, session?.status, session?.credentialId, started?.status].join(
    '|',
  )
}
