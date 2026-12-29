/** The overseer's runs and log (POD-154): one open run per person, and guarded moves. */
import { asUserId, firstAdminMemberId, type SessionId } from '@podium/model'
import { describe, expect, it } from 'vitest'
import { openTestStore } from '../test-support/open-test-store'
import { memberFacts } from './fixtures/test-support'
import { OVERSEER_RUNS_KEPT } from './overseer'

const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 8, minute)).toISOString()
const session = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}` as SessionId
const OTHER = asUserId('usr_other')

async function fixture() {
  const store = await openTestStore(':memory:')
  await memberFacts(store).create(
    { id: OTHER, displayName: 'Other', role: 'member', createdAt: at(0), disabledAt: null },
    'not-a-real-hash',
  )
  return { store, runs: store.overseer, me: await firstAdminMemberId(store) }
}

describe('overseer runs', () => {
  it('has one open run per person, whoever asks again', async () => {
    const { runs, me } = await fixture()
    const run = await runs.openOrGetRun(me, at(0))
    expect((await runs.openOrGetRun(me, at(1))).id).toBe(run.id)
    const other = await runs.openOrGetRun(OTHER, at(1))
    expect(other.id).not.toBe(run.id)
    await runs.endRun(run.id, at(2))
    expect(await runs.openRun(me)).toBeUndefined()
    expect((await runs.openRun(OTHER))?.id).toBe(other.id)
    expect((await runs.openOrGetRun(me, at(3))).id).not.toBe(run.id)
  })

  it('counts its starts, and starts nothing once it is ending or over', async () => {
    const { runs, me } = await fixture()
    const run = await runs.openOrGetRun(me, at(0))
    expect(await runs.startSession(run.id, session(1), at(1))).toMatchObject({ starts: 1 })
    expect(await runs.startSession(run.id, session(2), at(2))).toMatchObject({
      starts: 2,
      sessionId: session(2),
    })
    await runs.askHandover(run.id, at(3))
    expect(await runs.startSession(run.id, session(3), at(4))).toBeUndefined()
    await runs.endRun(run.id, at(5))
    expect(await runs.startSession(run.id, session(3), at(6))).toBeUndefined()
  })

  it('keeps the first handover', async () => {
    const { runs, me } = await fixture()
    const run = await runs.openOrGetRun(me, at(0))
    await runs.writeHandover(run.id, 'From the overseer', 'overseer')
    await runs.writeHandover(run.id, 'From the log', 'log')
    await runs.endRun(run.id, at(1))
    expect(await runs.lastHandover(me)).toMatchObject({
      handover: 'From the overseer',
      handoverSource: 'overseer',
    })
    expect(await runs.lastHandover(OTHER)).toBeUndefined()
  })

  it('reads a log in the order it was written', async () => {
    const { runs, me } = await fixture()
    const run = await runs.openOrGetRun(me, at(0))
    for (const [n, body] of ['one', 'two', 'three'].entries())
      await runs.append(run, { kind: 'accepted', body }, at(n))
    expect((await runs.entries(run)).map((entry) => entry.body)).toEqual(['one', 'two', 'three'])
    // A replacement is given the end of a long one.
    expect((await runs.entries(run, 2)).map((entry) => entry.body)).toEqual(['two', 'three'])
  })

  it('raises a held entry to blocked while it is open, and settles it once', async () => {
    const { runs, me } = await fixture()
    const run = await runs.openOrGetRun(me, at(0))
    const held = await runs.append(run, { kind: 'held', body: 'Merge?', state: 'open' }, at(1))
    expect(await runs.raise(held.id)).toMatchObject({ kind: 'blocked', state: 'open' })
    expect(await runs.raise(held.id)).toBeUndefined()
    const yes = { state: 'answered', answer: 'Yes', at: at(2) } as const
    expect(await runs.settle(held.id, yes)).toMatchObject({ state: 'answered', answer: 'Yes' })
    expect(await runs.settle(held.id, yes)).toBeUndefined()
    const other = await runs.append(run, { kind: 'held', body: 'Buy?', state: 'open' }, at(3))
    // What waits for the person, raised or not, and nothing that is settled.
    expect((await runs.openItems(run)).map((entry) => entry.id)).toEqual([other.id])
    await runs.settle(other.id, { state: 'cleared', at: at(4) })
    expect(await runs.raise(other.id)).toBeUndefined()
    expect(await runs.openItems(run)).toEqual([])
  })

  it(`keeps a person's last${OVERSEER_RUNS_KEPT} runs, with their entries`, async () => {
    const { runs, me } = await fixture()
    const other = await runs.openOrGetRun(OTHER, at(0))
    const made = []
    for (let n = 0; n <= OVERSEER_RUNS_KEPT; n++) {
      const run = await runs.openOrGetRun(me, at(n))
      await runs.append(run, { kind: 'accepted', body: `run ${n}` }, at(n))
      await runs.endRun(run.id, at(n))
      made.push(run)
    }
    // The next start clears what is past the last ones.
    await runs.openOrGetRun(me, at(OVERSEER_RUNS_KEPT + 1))
    const kept = await runs.runsByIds(made.map((run) => run.id))
    expect(kept.map((run) => run.id)).not.toContain(made[0]!.id)
    expect(kept.map((run) => run.id)).toContain(made.at(-1)!.id)
    expect(await runs.entries(made[0]!)).toEqual([])
    expect(await runs.entries(made.at(-1)!)).toHaveLength(1)
    expect((await runs.openRun(OTHER))?.id).toBe(other.id)
  })
})
