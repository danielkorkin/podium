/**
 * THE OFFER OF A SESSION WHOSE PLAN IS USED UP (POD-20): one opening's view model.
 *
 * The offer is a one-off server answer (`sessions.limitOffer`), read when the notice opens and
 * again when a record it depends on changes ({@link limitOfferTrigger}), or once after the delay
 * the offer itself names (`readAgainInMs`); it never polls. Which ways on there are is the server's
 * to say: nothing here judges a credential or a quota.
 */

import type { MobxPool } from '@podium/client-graph'
import { here } from '@podium/client-graph/lookup'
import type {
  LimitOffer,
  SessionContinueAfterLimitInput,
  SessionContinueAfterLimitOutput,
} from '@podium/commands'
import { type SessionId, usageLimitStop } from '@podium/model/browser'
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
      // Offline, or another person's session: no offer to make.
      if (read === this.reads) this.show(null)
    }
  }

  /** Do `choice` for the stop on screen; answers the new session, where one starts. */
  async choose(choice: LimitChoice): Promise<SessionId | undefined> {
    const stop = this.offer?.stop
    if (stop === undefined || this.busy) return undefined
    this.start()
    let failed: string | undefined
    let next: SessionId | undefined
    try {
      next = (await this.port.choose({ sessionId: this.sessionId, stop, choice })).sessionId
    } catch (error) {
      failed = error instanceof Error ? error.message : String(error)
    }
    await this.load()
    this.end(failed)
    return next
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
  // The provider's sentence may follow the stop, and bring the reset that is waited for.
  const stop = usageLimitStop(session?.agentState)
  return [stop?.since, stop?.text, session?.status, session?.credentialId, started?.status].join(
    '|',
  )
}
