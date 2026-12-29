/** When a phone's Live Activity starts, changes and ends: a clock, and no store or network. */
import { describe, expect, it } from 'vitest'
import { NEW_ACTIVITY_STATE, type PushActivityState } from '../../store/push-devices'
import { type ActivityEvent, activityPush, allWorkProps, decideActivity } from './activity'
import { APNS_MAX_PAYLOAD_BYTES } from './apns-client'
import { leafProgress, type WorkSummary } from './summary'
import { MAX_CARD_TEXT, MAX_NEED_TEXT, shortLine } from './text'
import {
  ACTIVITY_ATTENTION_GAP_MS,
  ACTIVITY_MAX_MS,
  ACTIVITY_QUIET_MS,
  ACTIVITY_RENEW_MS,
  ACTIVITY_ROUTINE_GAP_MS,
  ACTIVITY_STALE_MS,
} from './timing'

const T0 = Date.parse('2026-12-01T10:00:00.000Z')
const MINUTE = 60_000
const QUIET: WorkSummary = {
  working: 0,
  waiting: 0,
  newestWaitAt: 0,
  needs: null,
  top: null,
  nextSnoozeEnd: null,
}
const WORKING: WorkSummary = { ...QUIET, working: 2 }
const waiting = (since: number, count = 1): WorkSummary => ({
  ...QUIET,
  waiting: count,
  newestWaitAt: since,
  needs: {
    sessionId: 'session-1',
    issueId: null,
    title: 'Fix the login',
    kind: 'question',
    text: 'Keep the old cookie?',
    since: new Date(since).toISOString(),
  },
})

/** One phone over time: every look sends successfully, and the phone reports a started card. */
class Phone {
  state: PushActivityState = NEW_ACTIVITY_STATE
  readonly sent: { event: ActivityEvent; priority: number; at: number }[] = []
  private cards = 0

  constructor(readonly reportsCards = true) {}

  look(summary: WorkSummary, now: number): number | null {
    const props = allWorkProps(summary, { serverId: 'server-1', private: false, now })
    const { state, send, wakeAt } = decideActivity(this.state, true, summary, props, now)
    this.state = send ? send.sent : state
    if (send) this.sent.push({ event: send.event, priority: send.priority, at: now })
    if (send?.event === 'start' && this.reportsCards)
      this.state = {
        ...this.state,
        activityId: `card-${++this.cards}`,
        activityToken: `token-${this.cards}`,
        activityStartedAt: now,
        startClaimedAt: null,
      }
    return wakeAt
  }

  /** Let time pass with an unchanged summary, looking whenever the last look asked to. */
  pass(summary: WorkSummary, from: number, until: number): void {
    let now = from
    for (let looks = 0; looks < 2_000; looks++) {
      const cards = this.cards
      let wakeAt = this.look(summary, now)
      // The phone's report of a new card is a look of its own.
      if (this.cards > cards) wakeAt = now + 1_000
      if (wakeAt === null || wakeAt > until) return
      now = Math.max(wakeAt, now + 1_000)
    }
    throw new Error('it never stops looking')
  }

  events(): string[] {
    return this.sent.map((push) => push.event)
  }
}

describe('a Live Activity', () => {
  it('starts once for a burst of work, and ends after ten quiet minutes', () => {
    const phone = new Phone()
    phone.look(QUIET, T0)
    expect(phone.sent).toEqual([])
    phone.look(WORKING, T0)
    const wakeAt = phone.look(QUIET, T0 + 5 * MINUTE)
    expect(wakeAt).toBe(T0 + 5 * MINUTE + ACTIVITY_QUIET_MS)
    phone.look(QUIET, wakeAt ?? 0)
    expect(phone.events()).toEqual(['start', 'update', 'end'])
    expect(phone.state.activityToken).toBeNull()
  })

  it('does not start again after a short pause, and does after a quiet ten minutes', () => {
    const phone = new Phone(false)
    phone.look(WORKING, T0)
    phone.state = { ...phone.state, startClaimedAt: null }
    phone.look(QUIET, T0 + MINUTE)
    phone.look(WORKING, T0 + 5 * MINUTE)
    expect(phone.events()).toEqual(['start'])
    phone.look(QUIET, T0 + 6 * MINUTE)
    phone.look(WORKING, T0 + 6 * MINUTE + ACTIVITY_QUIET_MS)
    expect(phone.events()).toEqual(['start', 'start'])
  })

  it('stays while something waits, renewed before it goes stale', () => {
    const phone = new Phone()
    phone.pass(waiting(T0), T0, T0 + 3 * 60 * MINUTE)
    expect(phone.events()).not.toContain('end')
    const times = phone.sent.map((push) => push.at)
    for (let i = 1; i < times.length; i++)
      expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeLessThan(ACTIVITY_STALE_MS)
    expect(times.length).toBe(1 + (3 * 60 * MINUTE) / ACTIVITY_RENEW_MS)
  })

  it('sends attention at once and counts later, each no more often than its gap', () => {
    const phone = new Phone()
    phone.look(WORKING, T0)
    const now = T0 + 5_000
    expect(phone.look(waiting(now), now)).toBe(T0 + ACTIVITY_ATTENTION_GAP_MS)
    phone.look(waiting(now), T0 + ACTIVITY_ATTENTION_GAP_MS)
    expect(phone.sent.at(-1)).toMatchObject({ event: 'update', priority: 10 })
    const sentAt = T0 + ACTIVITY_ATTENTION_GAP_MS
    const more = { ...waiting(now), working: 3 }
    expect(phone.look(more, sentAt + 1_000)).toBe(sentAt + ACTIVITY_ROUTINE_GAP_MS)
    phone.look(more, sentAt + ACTIVITY_ROUTINE_GAP_MS)
    expect(phone.sent.at(-1)).toMatchObject({ event: 'update', priority: 5 })
    expect(phone.sent).toHaveLength(3)
  })

  describe("after Apple's 8 hours", () => {
    it.each([
      ['work', WORKING],
      ['a wait', waiting(T0)],
    ])('%s that just goes on starts no second one', (_name, summary) => {
      const phone = new Phone()
      phone.pass(summary, T0, T0 + 3 * ACTIVITY_MAX_MS)
      expect(phone.events().filter((event) => event === 'start')).toHaveLength(1)
      expect(phone.state.activityToken).toBeNull()
      expect(phone.sent.at(-1)?.at).toBeLessThan(T0 + ACTIVITY_MAX_MS)
    })

    it('a new wait starts one, once', () => {
      const phone = new Phone()
      const later = T0 + ACTIVITY_MAX_MS + MINUTE
      phone.pass(waiting(T0), T0, later)
      phone.look(waiting(later, 2), later)
      phone.look(waiting(later, 2), later + 1_000)
      expect(phone.events().filter((event) => event === 'start')).toHaveLength(2)
    })

    it('a new burst starts one', () => {
      const phone = new Phone()
      phone.pass(WORKING, T0, T0 + ACTIVITY_MAX_MS + MINUTE)
      const quiet = T0 + ACTIVITY_MAX_MS + 2 * MINUTE
      phone.look(QUIET, quiet)
      phone.look(WORKING, quiet + ACTIVITY_QUIET_MS)
      expect(phone.events().filter((event) => event === 'start')).toHaveLength(2)
    })
  })

  it('a card the person closed stays closed until something new', () => {
    const phone = new Phone()
    phone.look(WORKING, T0)
    // Apple refused its token.
    phone.state = { ...phone.state, activityToken: null }
    phone.pass(WORKING, T0 + MINUTE, T0 + 60 * MINUTE)
    expect(phone.events()).toEqual(['start'])
    phone.look(waiting(T0 + 61 * MINUTE), T0 + 61 * MINUTE)
    expect(phone.events()).toEqual(['start', 'start'])
  })

  it('a start the phone never reported is not repeated, even for a new wait', () => {
    const phone = new Phone(false)
    phone.look(WORKING, T0)
    phone.look(waiting(T0 + MINUTE), T0 + MINUTE)
    expect(phone.events()).toEqual(['start'])
  })

  it('waits as long as Apple asked', () => {
    const phone = new Phone()
    phone.state = { ...phone.state, holdUntil: T0 + 15 * MINUTE }
    expect(phone.look(WORKING, T0)).toBe(T0 + 15 * MINUTE)
    expect(phone.sent).toEqual([])
    phone.look(WORKING, T0 + 15 * MINUTE)
    expect(phone.events()).toEqual(['start'])
  })
})

describe('the content', () => {
  const summary: WorkSummary = {
    ...waiting(T0),
    top: {
      issueId: 'issue-1',
      ref: 'ABC-7',
      title: 'Secret plan',
      done: 2,
      waiting: 1,
      working: 1,
      total: 5,
    },
  }

  it('names nothing on a private phone', () => {
    const props = allWorkProps(summary, { serverId: 'server-1', private: true, now: T0 })
    expect(props).toMatchObject({
      waiting: 1,
      needs: {
        sessionId: 'session-1',
        title: null,
        text: null,
        kind: 'question',
        since: new Date(T0).toISOString(),
      },
      top: { ref: null, title: null, done: 2, waiting: 1, working: 1, total: 5 },
    })
    const push = activityPush(
      { environment: 'sandbox', bundleId: 'com.example.podium' },
      'token',
      'start',
      10,
      props,
      T0,
    )
    expect(JSON.stringify(push)).not.toMatch(/Secret plan|Fix the login|Keep the old|ABC-7/)
  })

  it.each([
    '😀',
    '\\',
    '"',
    '\ud800',
  ])('stays under 4 KB with every text full of %j', (character) => {
    const props = allWorkProps(
      {
        ...summary,
        needs: {
          sessionId: 's'.repeat(64),
          issueId: null,
          title: shortLine(character.repeat(500), MAX_CARD_TEXT),
          kind: 'permission',
          text: shortLine(character.repeat(500), MAX_NEED_TEXT),
          since: new Date(T0).toISOString(),
        },
        top: {
          issueId: 'i'.repeat(64),
          ref: 'ABCDEFGH-123456',
          title: shortLine(character.repeat(500), MAX_CARD_TEXT),
          done: 1_000,
          waiting: 1_000,
          working: 1_000,
          total: 1_000,
        },
      },
      { serverId: 'x'.repeat(64), private: false, now: T0 },
    )
    const at = { environment: 'production', bundleId: 'com.example.podium' } as const
    const { payload } = activityPush(at, 'token', 'start', 10, props, T0)
    // A good part is left for fields to come.
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThan(APNS_MAX_PAYLOAD_BYTES - 1_000)
  })

  it('sends the next question of the same agent at once', () => {
    const phone = new Phone()
    phone.look(waiting(T0), T0)
    phone.look(waiting(T0 + MINUTE), T0 + MINUTE)
    expect(phone.sent.at(-1)).toMatchObject({ event: 'update', priority: 10 })
  })

  it('has the shape expo-widgets reads', () => {
    const props = allWorkProps(summary, { serverId: 'server-1', private: false, now: T0 })
    const at = { environment: 'production', bundleId: 'com.example.podium' } as const
    const start = activityPush(at, 'token', 'start', 10, props, T0)
    expect(start).toMatchObject({
      topic: 'com.example.podium.push-type.liveactivity',
      pushType: 'liveactivity',
      payload: {
        aps: {
          timestamp: T0 / 1_000,
          event: 'start',
          'content-state': { name: 'AllWork', props: JSON.stringify(props) },
          'attributes-type': 'LiveActivityAttributes',
          attributes: {},
          'input-push-token': 1,
          'stale-date': (T0 + ACTIVITY_STALE_MS) / 1_000,
          alert: { title: 'Podium', body: '1 agent needs you' },
        },
      },
    })
    const end = activityPush(at, 'token', 'end', 10, props, T0)
    expect(end.payload.aps).toMatchObject({ event: 'end', 'dismissal-date': T0 / 1_000 })
    expect(end.payload.aps).not.toHaveProperty('stale-date')
  })
})

describe('task progress', () => {
  it('counts leaf tasks: no phases, proposals or dropped work', () => {
    const row = (id: string, parentId: string | null, patch = {}) =>
      ({ id, parentId, stage: 'backlog', closedReason: null, type: 'task', ...patch }) as never
    expect(
      leafProgress(
        [
          row('root', null),
          row('phase', 'root', { type: 'phase' }),
          row('empty phase', 'root', { type: 'phase' }),
          row('done', 'phase', { stage: 'done' }),
          row('open', 'phase'),
          row('asks', 'phase'),
          row('runs', 'phase'),
          row('proposed', 'root', { stage: 'proposed' }),
          row('dropped', 'root', { stage: 'done', closedReason: 'cancelled' }),
        ],
        {
          // An agent on a finished task or on the epic itself adds nothing; one that asks and one
          // that works on the same task are one task that waits.
          waiting: new Set(['asks', 'done'] as never[]),
          working: new Set(['runs', 'asks', 'root', null] as never[]),
        },
      ),
    ).toEqual({ done: 1, waiting: 1, working: 1, total: 4 })
    expect(leafProgress([row('alone', null)], { waiting: new Set(), working: new Set() })).toEqual({
      done: 0,
      waiting: 0,
      working: 0,
      total: 1,
    })
  })
})
