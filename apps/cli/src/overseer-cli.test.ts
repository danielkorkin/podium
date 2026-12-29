import type { SyncSubmitTransport } from '@podium/protocol'
import { describe, expect, it, vi } from 'vitest'
import { resolvePlan } from './cli'
import { helpText, OverseerCliError, runOverseerCli } from './overseer-cli'

function client() {
  const submit = vi.fn(async (_envelope: { command: string; input: unknown }) => ({
    outcome: 'applied',
    result: { ok: true },
    receipt: { feedId: 'f', epoch: 'e', seq: 1 },
    replayed: false,
  }))
  return {
    submit,
    value: { sync: { submit: { mutate: submit } } } as unknown as SyncSubmitTransport,
  }
}

describe('podium overseer', () => {
  it('leaves the handover it reads, from a file or standard input', async () => {
    const c = client()
    const read = vi.fn((path: string) => (path === '-' ? 'From the pipe.\n' : 'From the file.\n'))
    expect(await runOverseerCli(['handover', '--file', '-'], c.value, read)).toBe('handover left')
    await runOverseerCli(['handover', '--file', 'notes.md'], c.value, read)
    expect(c.submit.mock.calls.map(([sent]) => [sent.command, sent.input])).toEqual([
      ['overseer.handover', { handover: 'From the pipe.' }],
      ['overseer.handover', { handover: 'From the file.' }],
    ])
  })

  it('sends nothing for an empty text, a missing file name or a command it does not know', async () => {
    const c = client()
    for (const argv of [
      ['handover', '--file', '-'],
      ['handover'],
      ['handover', 'The text itself'],
      ['handover', '--text', 'x'],
      ['say', 'hello'],
      ['answer'],
      ['answer', 'ixn_1'],
      ['answer', 'ixn_1', '--option', 'first'],
      ['answer', 'ixn_1', 'yes', '--option', '1'],
      ['hold', 'ixn_1'],
    ])
      await expect(runOverseerCli(argv, c.value, () => ' \n')).rejects.toThrow(OverseerCliError)
    expect(c.submit).not.toHaveBeenCalled()
  })

  it('answers a prompt by number or in words, and holds one with its reason', async () => {
    const c = client()
    await runOverseerCli(['answer', 'ixn_1', '--option', '2', '--option', '1'], c.value)
    await runOverseerCli(['answer', 'ixn_1', '--text', 'Use Postgres'], c.value)
    await runOverseerCli(['hold', 'offer:s1:t', '--why', 'Only you know'], c.value)
    expect(c.submit.mock.calls.map(([sent]) => [sent.command, sent.input])).toEqual([
      ['overseer.answer', { id: 'ixn_1', options: [2, 1] }],
      ['overseer.answer', { id: 'ixn_1', text: 'Use Postgres' }],
      ['overseer.hold', { id: 'offer:s1:t', why: 'Only you know' }],
    ])
  })

  it('is a command of podium, with help of its own', async () => {
    expect(resolvePlan({}, ['overseer', 'handover', '--file', '-'], {}, false)).toEqual({
      kind: 'overseer',
      args: ['handover', '--file', '-'],
    })
    expect(await runOverseerCli(['--help'], client().value)).toBe(helpText())
  })
})
