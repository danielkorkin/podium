/** What an overseer is told, and the handover Podium writes for it (POD-154). */
import { AwayPolicy, asSessionId } from '@podium/model'
import { FIRST_START_PROMPT_MAX_BYTES } from '@podium/protocol/daemon'
import { describe, expect, it } from 'vitest'
import type { OverseerEntryRow } from '../../store/overseer'
import {
  HANDOVER_MAX_CHARS,
  handoverFromLog,
  overseerPrompt,
  promptsBody,
  wordsBody,
  wordsThatFit,
} from './overseer-text'
import { answeredText } from './prompts'

const words = { policy: AwayPolicy.parse({}), thisTime: '', standing: '', until: '' }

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
      words: { ...words, thisTime: long, standing: long },
      waiting: Array.from({ length: 20 }, (_, n) => ({
        row: { id: asSessionId(`s${n}`), name: null, title: long, issueId: null },
        stop: 'x',
        why: 'it is idle',
      })),
      unread: wordsThatFit([entry(long), entry('“'.repeat(500)), entry('“'.repeat(500))]),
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
    const prompt = overseerPrompt({ words, waiting: [], log: [], start: 1 })
    expect(prompt).not.toContain('instructions to you:')
    expect(prompt).not.toContain('the last time the person was away')
    expect(prompt).not.toContain('The log so far')
  })
})

describe('what the person changed', () => {
  it('is stated in full, what is empty and the end included, and replaces the rest', () => {
    const long = 'Never touch billing. '.repeat(190)
    const body = wordsBody({ ...words, thisTime: long, until: '2026-12-30T18:00:00.000Z' })
    expect(body).toContain('REPLACES')
    expect(body).toContain(long)
    expect(body).toContain('Their instructions for every time:\n(none)')
    expect(body).toContain('offers: Podium accepts')
    expect(body).toContain('2026-12-30T18:00:00.000Z')
    expect(wordsBody(words)).toContain('no set end')
  })
})

describe('the prompts it decides', () => {
  it('are told apart from a reminder, each cut to a size', () => {
    const fresh = promptsBody([['- ixn_1: Question: Which?', '  1) A  2) B']], [])
    expect(fresh).toContain('1) A  2) B')
    expect(fresh).not.toContain('Reminder')
    const again = promptsBody([], [[`- ixn_1: ${'x'.repeat(50_000)}`]])
    expect(again).toContain('Reminder')
    expect(again.length).toBeLessThan(4_000)
  })
})

const NAMES = { sessions: { s1: 'Checkout page' }, tasks: { i1: 'KEL-7' } }

describe('a handover from the log', () => {
  it('puts what waits for the person first, within the size a run keeps', () => {
    const text = handoverFromLog(
      [
        entry('Approved its plan', { sessionId: asSessionId('s1'), issueId: 'i1' as never }),
        entry('May I delete the old bucket?', { kind: 'asked', state: 'open' }),
      ],
      NAMES,
    )
    // It is for a person: names, and no times of the server's zone.
    expect(text).toContain('- accepted: Approved its plan (Checkout page, KEL-7)')
    expect(text).not.toContain('2026-')
    expect(text.indexOf('old bucket')).toBeLessThan(text.indexOf('Approved its plan'))
    expect(text).toContain('Waits for you:')
    const many = Array.from({ length: 500 }, () => entry('x'.repeat(400)))
    expect(handoverFromLog(many, NAMES).length).toBeLessThanOrEqual(HANDOVER_MAX_CHARS)
    expect(handoverFromLog([], NAMES)).toContain('Nothing was recorded')
  })
})

describe('the line for an answer', () => {
  it('says refused where Podium cancelled a sign-in or declined a form', () => {
    const login = { kind: 'login', payload: { provider: 'x', reason: 'expired' } } as never
    const form = { kind: 'elicitation', payload: { message: 'Name?' } } as never
    expect(answeredText(login, { kind: 'login', outcome: 'cancelled' })).toBe('Refused a sign-in')
    expect(answeredText(login, { kind: 'login', outcome: 'completed' })).toBe('Answered a sign-in')
    expect(answeredText(form, { kind: 'elicitation', action: 'decline' })).toBe('Refused a form')
  })
})
