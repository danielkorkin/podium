import { asMachineId, asSessionId } from '@podium/model'
import { SessionSecretName } from '@podium/protocol'
import { describe, expect, it, vi } from 'vitest'
import {
  bareSecretCommand,
  dropHeldSecrets,
  editedRange,
  type GiveSecret,
  holdSecret,
  insertSecretText,
  placeHeldSecrets,
  secretMarker,
  secretName,
  secretSource,
  takeSecretCommand,
} from './session-secret'

/** Obviously fake. */
const PLANTED = 'sk-FAKE-planted-held-secret'

describe('takeSecretCommand', () => {
  const take = (text: string, caret = text.length) => takeSecretCommand(text, caret)
  it('takes the command and what was typed after it, and leaves the rest of the message', () => {
    expect(take('/secret abc')).toEqual({ text: '', caret: 0, value: 'abc' })
    expect(take('/secret ')).toEqual({ text: '', caret: 0, value: '' })
    expect(take('Go. /Secret\nabc')).toEqual({ text: 'Go. ', caret: 4, value: 'abc' })
    // Typed in front of a message already there: that message is not the secret.
    expect(take('/secret deploy this', 8)).toEqual({ text: 'deploy this', caret: 0, value: '' })
  })
  it('leaves everything else alone', () => {
    for (const text of ['/secret', '/secrets ', 'a/secret b', 'cat /etc/secret x', 'secret x'])
      expect(take(text)).toBeNull()
  })
  it('finds the command alone at the end of what is sent', () => {
    expect(bareSecretCommand('Go. /secret')).toBe('Go. ')
    expect(bareSecretCommand('/secret  ')).toBe('')
    expect(bareSecretCommand('about /secret here')).toBeNull()
  })
})

it('finds what an edit put in, never short of the end of a pasted secret', () => {
  const pasted = (before: string, put: string, after: string) => {
    const next = before + put + after
    return takeSecretCommand(next, editedRange(before + after, next).end)
  }
  expect(pasted('', '/secret ab3', '')).toMatchObject({ text: '', value: 'ab3' })
  expect(pasted('x ', '/secret ab3', ' now')).toMatchObject({ text: 'x  now', value: 'ab3' })
  // The text around it starts and ends in the same letters.
  expect(pasted('xb ', '/secret ab ', '3')).toMatchObject({ text: 'xb 3', value: 'ab' })
  expect(pasted('ab3\n', '/secret ab3', '')).toMatchObject({ text: 'ab3\n', value: 'ab3' })
})

it('a typed name becomes one the server takes', () => {
  for (const [typed, saved] of [
    ['stripe key', 'STRIPE_KEY'],
    ['2fa-code', '_2FA_CODE'],
    [' a.b/../c ', 'A_B_C'],
  ] as const) {
    expect(secretName(typed)).toBe(saved)
    expect(SessionSecretName.safeParse(saved).success).toBe(true)
  }
})

it('a value keeps its line breaks, and a reference must be whole', () => {
  expect(secretSource('a\nb\n')).toEqual({ source: { value: 'a\nb\n' } })
  expect(secretSource(' op://V/I/f ')).toEqual({ source: { reference: 'op://V/I/f' } })
  expect(secretSource('op://V/I')).toHaveProperty('problem')
  expect(secretSource('x'.repeat(64 * 1024 + 1))).toHaveProperty('problem')
})

it('puts text in beside what is there', () => {
  expect(insertSecretText('Go now', 2, 'X')).toBe('Go X  now')
  expect(insertSecretText('', 0, 'X')).toBe('X ')
})

describe('a secret held for a task that has not started', () => {
  const where = { sessionId: asSessionId('s-new'), machineId: asMachineId('m1') }
  const text = `Deploy with ${secretMarker('KEY')}, and check ${secretMarker('KEY')}.`
  const placing = () => vi.fn<GiveSecret>(async ({ name }) => ({ path: `/run/${name}` }))

  it('goes to the machine once, and the prompt says where it is', async () => {
    const holder = {}
    holdSecret(holder, 'KEY', { value: 'old' })
    holdSecret(holder, 'KEY', { value: PLANTED })
    holdSecret(holder, 'UNUSED', { value: 'x' })
    const give = placing()
    const placed = await placeHeldSecrets(give, holder, { ...where, text })
    expect(give.mock.calls).toEqual([[{ ...where, name: 'KEY', source: { value: PLANTED } }]])
    expect(placed).toEqual({ text: expect.stringContaining('`/run/KEY`') })
    expect(JSON.stringify(placed)).not.toContain(PLANTED)
    expect((placed as { text: string }).text.startsWith(text)).toBe(true)
  })

  it('is not another client’s, and is gone once dropped', async () => {
    const holder = {}
    holdSecret(holder, 'KEY', { value: PLANTED })
    const give = placing()
    expect(await placeHeldSecrets(give, {}, { ...where, text })).toEqual({
      problem: expect.stringContaining('no longer has the value of KEY'),
    })
    dropHeldSecrets(holder)
    expect(await placeHeldSecrets(give, holder, { ...where, text })).toHaveProperty('problem')
    expect(give).not.toHaveBeenCalled()
  })

  it('that cannot be placed says why, without the value, and is still held', async () => {
    const holder = {}
    holdSecret(holder, 'KEY', { value: PLANTED })
    const give = placing()
    give.mockResolvedValueOnce({ refusal: { detail: 'The machine is offline.' } })
    give.mockRejectedValueOnce(new Error(`bad input ${PLANTED}`))
    for (const why of ['The machine is offline.', 'Podium could not reach the server. Try again.'])
      expect(await placeHeldSecrets(give, holder, { ...where, text })).toEqual({
        problem: `KEY was not given. ${why}`,
      })
    expect(await placeHeldSecrets(give, holder, { ...where, text })).toHaveProperty('text')
  })
})
