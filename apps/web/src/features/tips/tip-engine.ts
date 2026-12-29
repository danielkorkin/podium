import { lazy } from '@podium/mobx-helpers'
import { action, observableRef, reaction } from 'mobx'
import {
  ALL_TIP_IDS,
  TIP_IDS,
  type TipCard,
  type TipId,
  type TipLog,
  type TipMoment,
  type TipOutcome,
} from './types'

export const TIP_QUIET_MS = 3_000
export const TIP_GAP_MS = 20_000
interface Registration {
  id: TipId
  read(): TipMoment
  wasActive: boolean
}
interface Pending {
  registration: Registration
  replay: boolean
}
export interface ShowingTip extends Pending {
  index: number
  card: TipCard
}

/** UI state for the single shell host. Deadlines use one timer, never a polling clock. */
export class TipEngine {
  @observableRef accessor registrations: readonly Registration[] = []
  @observableRef accessor current: ShowingTip | null = null
  /** The sidebar slot tips open in, while one is mounted. */
  @observableRef accessor dock: HTMLElement | null = null
  /**
   * Something waits for the person, so tips wait too. Only a tip they ask for
   * from the guide opens while this is on. The host sets it.
   */
  private held = false
  private pending: Pending[] = []
  private lastInput = -Infinity
  private lastClosed = -Infinity
  private timer: ReturnType<typeof setTimeout> | undefined
  private connected = false
  constructor(
    readonly log: TipLog,
    private readonly anchorExists: (name: string) => boolean,
    private readonly now = Date.now,
    private readonly gap = TIP_GAP_MS,
  ) {}
  @lazy get progress(): number {
    return TIP_IDS.filter((id) => this.log.isSeen(id)).length
  }
  @lazy get badgeVisible(): boolean {
    return (
      this.log.ready &&
      this.log.enabled &&
      this.registrations.length > 0 &&
      this.progress < TIP_IDS.length
    )
  }
  @action setDock(dock: HTMLElement | null): void {
    this.dock = dock
  }
  @action hold(on: boolean): void {
    if (on === this.held) return
    this.held = on
    const current = this.current
    if (on && current && !current.replay) {
      this.hideWithoutOutcome()
      // Not answered, so it comes back. The one GitHub ask was spent on showing.
      if (!current.card.standalone)
        this.pending.unshift({ registration: current.registration, replay: false })
    }
    this.schedule()
  }
  connect(): () => void {
    this.connected = true
    const stop = reaction(
      () => [this.log.ready, this.log.enabled, ...ALL_TIP_IDS.map((id) => this.log.isSeen(id))],
      () => this.reconcile(),
      { fireImmediately: true },
    )
    return () => {
      stop()
      this.connected = false
      clearTimeout(this.timer)
      this.hideWithoutOutcome()
    }
  }
  @action register(id: TipId, read: () => TipMoment): () => void {
    const registration: Registration = { id, read, wasActive: false }
    this.registrations = [...this.registrations, registration]
    this.refresh()
    return () => this.unregister(registration)
  }
  @action private unregister(registration: Registration): void {
    this.registrations = this.registrations.filter((r) => r !== registration)
    const dropped = this.pending.filter((p) => p.registration === registration)
    this.pending = this.pending.filter((p) => p.registration !== registration)
    this.handOver(dropped)
    if (this.current?.registration === registration) this.close('dismissed')
  }
  /** Called after a registration's render. Inline card arrays need no memoization. */
  @action refresh(): void {
    for (const registration of this.registrations) {
      // Before hydration isSeen may conservatively return true. Preserve the edge.
      if (!this.log.ready) {
        registration.wasActive = false
        continue
      }
      const active = registration.read().active
      if (active && !registration.wasActive && !this.log.isSeen(registration.id)) {
        this.enqueue(registration, false)
      }
      registration.wasActive = active
    }
    const dropped = this.pending.filter((p) => !p.replay && !p.registration.read().active)
    this.pending = this.pending.filter((p) => !dropped.includes(p))
    this.handOver(dropped)
    // The standalone ask is spent on showing, which makes its trigger false.
    if (
      this.current &&
      !this.current.replay &&
      !this.current.card.standalone &&
      !this.current.registration.read().active
    )
      this.close('dismissed')
    this.schedule()
  }
  /** A second place with the same ID takes over if the first leaves the queue. */
  private handOver(dropped: readonly Pending[]): void {
    for (const { registration } of dropped) {
      const heir = this.registrations.find(
        (r) => r !== registration && r.id === registration.id && r.read().active,
      )
      if (heir && !this.log.isSeen(heir.id)) this.enqueue(heir, false)
    }
  }
  // Several mounted copies can register one moment (a hidden chat offer beside
  // the visible native one). Replay uses the copy whose first anchor is on screen.
  private replayable(id: TipId): Registration | undefined {
    return this.registrations.find((r) => {
      if (r.id !== id) return false
      const card = r.read().cards[0]
      return !!card && this.anchorExists(card.anchor)
    })
  }
  /**
   * Whether asking for it would show it now: its place is on screen and, for a
   * moment not seen yet, it has happened. The guide offers Show or Replay then.
   */
  canReplay(id: TipId): boolean {
    const registration = this.replayable(id)
    return !!registration && (this.log.isSeen(id) || registration.read().active)
  }
  @action replay(id: TipId): void {
    const registration = this.replayable(id)
    if (!registration || !this.log.ready || !this.log.enabled) return
    this.enqueue(registration, true)
    this.schedule()
  }
  private enqueue(registration: Registration, replay: boolean): void {
    if (this.current?.registration.id === registration.id) return
    const queued = this.pending.find((p) => p.registration.id === registration.id)
    if (queued && (queued.replay || !replay)) return
    // Asked for by hand: it no longer waits its turn as an automatic tip.
    if (queued) this.pending = this.pending.filter((p) => p !== queued)
    this.pending.push({ registration, replay })
  }
  @action input(): void {
    this.lastInput = this.now()
    this.schedule()
  }
  @action wake(): void {
    this.schedule()
  }
  @action private reconcile(): void {
    if (!this.log.ready || !this.log.enabled) this.hideWithoutOutcome()
    if (this.log.ready) {
      this.pending = this.pending.filter((p) => p.replay || !this.log.isSeen(p.registration.id))
      this.refresh()
    } else this.schedule()
  }
  private mayShow(pending: Pending): boolean {
    return pending.replay || !this.held
  }
  private schedule(): void {
    clearTimeout(this.timer)
    if (
      !this.connected ||
      this.current ||
      !this.log.ready ||
      !this.log.enabled ||
      !this.pending.some((p) => this.mayShow(p))
    )
      return
    const wait = Math.max(
      0,
      this.lastInput + TIP_QUIET_MS - this.now(),
      this.lastClosed + this.gap - this.now(),
    )
    this.timer = setTimeout(() => this.drain(), wait)
  }
  @action private drain(): void {
    if (!this.log.ready || !this.log.enabled || this.current) return
    for (const pending of this.pending.filter((p) => this.mayShow(p))) {
      this.pending = this.pending.filter((p) => p !== pending)
      const { registration, replay } = pending
      const moment = registration.read()
      if ((!replay && (!moment.active || this.log.isSeen(registration.id))) || !moment.cards.length)
        continue
      const card = moment.cards[0]
      if (!card || !this.anchorExists(card.anchor)) continue
      this.current = { ...pending, index: 0, card }
      this.log.record(registration.id, 'shown')
      // Spend it before the answer, so reloads and other devices cannot ask again.
      if (!replay && card.standalone) this.log.record(registration.id, 'finished')
      card.onShow?.()
      return
    }
  }
  @action next(): void {
    const current = this.current
    if (!current) return
    const cards = current.registration.read().cards.slice(0, 2)
    const card = cards[current.index + 1]
    if (!card) {
      this.close('finished')
      return
    }
    if (!this.anchorExists(card.anchor)) {
      this.close('dismissed')
      return
    }
    current.card.onHide?.()
    this.current = { ...current, index: current.index + 1, card }
    card.onShow?.()
  }
  @action close(outcome: Exclude<TipOutcome, 'shown'>): void {
    const current = this.current
    if (!current) return
    this.hideWithoutOutcome()
    this.log.record(current.registration.id, outcome)
    if (outcome === 'skipped-all') this.pending = []
    this.schedule()
  }
  @action private hideWithoutOutcome(): void {
    const current = this.current
    if (!current) return
    this.current = null
    this.lastClosed = this.now()
    current.card.onHide?.()
  }
}
