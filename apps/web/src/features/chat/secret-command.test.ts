import { SessionSecretName } from '@podium/protocol'
import { describe, expect, it } from 'vitest'
import { secretName, takeSecretCommand } from './secret-command'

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
