/** What an overseer is told, and the handover Podium writes for it (POD-154). */
import { asSessionId } from '@podium/model'
import { FIRST_START_PROMPT_MAX_BYTES } from '@podium/protocol/daemon'
import { describe, expect, it } from 'vitest'
import type { OverseerEntryRow } from '../../store/overseer'
import { HANDOVER_MAX_CHARS, handoverFromLog, overseerPrompt } from './overseer-text'

const entry = (body: string, over: Partial<OverseerEntryRow> = {}): OverseerEntryRow =>
  ({
    kind: 'accepted',
    body,
    createdAt: '2026-12-01T08:00:00.000Z',
    sessionId: null,
    issueId: null,
    state: null,
    ...over,
  }) as OverseerEntryRow

describe('an overseer’s first message', () => {
  it('fits a start however long its parts are, and keeps the newest of the log', () => {
    // Text that grows when it is encoded, as a prompt is counted.
    const long = '“\n"ü'.repeat(10_000)
    const prompt = overseerPrompt({
      waiting: Array.from({ length: 20 }, (_, n) => ({
        row: { id: asSessionId(`s${n}`), title: long, issueId: null },
        stop: 'x',
        why: 'it is idle',
      })),
      instructions: long,
      handover: long,
      log: Array.from({ length: 60 }, (_, n) => entry(`entry ${n} ${long}`)),
      start: 3,
    })
    expect(Buffer.byteLength(JSON.stringify(prompt))).toBeLessThanOrEqual(
      FIRST_START_PROMPT_MAX_BYTES,
    )
    expect(prompt).toContain('[cut here: too long]')
    expect(prompt).toContain('entry 59')
    expect(prompt).not.toContain('entry 0 ')
  })

  it('leaves out what there is none of', () => {
    const prompt = overseerPrompt({ waiting: [], instructions: ' ', log: [], start: 1 })
    expect(prompt).not.toContain('standing instructions to you')
    expect(prompt).not.toContain('the last time the person was away')
    expect(prompt).not.toContain('The log so far')
  })
})

describe('a handover from the log', () => {
  it('puts what waits for the person first, within the size a run keeps', () => {
    const text = handoverFromLog([
      entry('Approved its plan'),
      entry('May I delete the old bucket?', { kind: 'asked', state: 'open' }),
    ])
    expect(text.indexOf('old bucket')).toBeLessThan(text.indexOf('Approved its plan'))
    expect(text).toContain('Waits for you:')
    const many = Array.from({ length: 500 }, () => entry('x'.repeat(400)))
    expect(handoverFromLog(many).length).toBeLessThanOrEqual(HANDOVER_MAX_CHARS)
    expect(handoverFromLog([])).toContain('Nothing was recorded')
  })
})
