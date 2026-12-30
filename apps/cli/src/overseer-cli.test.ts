import { describe, expect, it, vi } from 'vitest'
import { resolvePlan } from './cli'
import {
  helpText,
  OverseerCliError,
  type OverseerClient,
  runOverseerCli,
  shownTime,
} from './overseer-cli'

function client(result: unknown = { ok: true }) {
  const submit = vi.fn(async (_envelope: { command: string; input: unknown }) => ({
    outcome: 'applied',
    result,
    receipt: { feedId: 'f', epoch: 'e', seq: 1 },
    replayed: false,
  }))
  const log = vi.fn(async (_input: unknown) => result)
  const read = { query: log }
  return {
    submit,
    log,
    value: {
      sync: { submit: { mutate: submit } },
      overseer: { log: read, status: read, agents: read, prompts: read },
    } as unknown as OverseerClient,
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
      ['shout', 'hello'],
      ['note'],
      ['note', 'two', 'texts'],
      ['tell', 'only-a-target'],
      ['block', 'A key'],
      ['block', '--item', 'x', '--why', 'y'],
      ['clear'],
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

  it('sends a message, a log line and an item as the server takes them', async () => {
    const c = client({
      item: 'e1',
      told: [
        { to: 'POD-1', ok: true, sessionId: 's1' },
        { to: 'x', ok: false, reason: 'there is no such session or task' },
      ],
    })
    const run = async (...argv: string[]) => await runOverseerCli(argv, c.value)
    expect(await run('tell', 'POD-1', 'x', 'Go on.', '--expect-reply')).toBe(
      'sent to POD-1 (session s1)\nnot sent to x: there is no such session or task',
    )
    expect(await run('moved', 'Started it.', '--session', 's1', '--issue', 'POD-1')).toBe(
      'logged: e1',
    )
    await run('block', 'A key', '--why', 'It is secret', '--option', 'Yes', '--option', 'No')
    await run('block', '--item', 'e0')
    await run('clear', 'e0')
    expect(c.submit.mock.calls.map(([sent]) => [sent.command, sent.input])).toEqual([
      ['overseer.tell', { to: ['POD-1', 'x'], text: 'Go on.', expectReply: true }],
      ['overseer.moved', { text: 'Started it.', sessionId: 's1', issue: 'POD-1' }],
      ['overseer.block', { text: 'A key', why: 'It is secret', options: ['Yes', 'No'] }],
      ['overseer.block', { item: 'e0' }],
      ['overseer.clear', { item: 'e0' }],
    ])
  })

  it('shows the log with the id of every item', async () => {
    const createdAt = '2026-12-29T18:00:00.000Z'
    const entry = { entryId: 'e1', kind: 'blocked', body: 'A key', createdAt, state: 'open' }
    const c = client({ entries: [entry] })
    expect(await runOverseerCli(['log', '--since', 'e0'], c.value)).toBe(
      `${shownTime(createdAt)}  e1  blocked [open]: A key`,
    )
    expect(c.log).toHaveBeenCalledWith({ since: 'e0' })
  })

  it('shows names and local times, and takes the short id it shows', async () => {
    const createdAt = '2026-12-29T18:00:00.000Z'
    const entryId = `${createdAt}_1a2b3c4d-0000-4000-8000-000000000000`
    const entry = { entryId, kind: 'moved', body: 'On', createdAt, sessionId: 's1', issueId: 'i1' }
    const names = { sessions: { s1: 'Checkout page' }, tasks: { i1: 'KEL-7' } }
    const c = client({ entries: [entry], names })
    const text = await runOverseerCli(['log'], c.value)
    expect(text).toBe(
      `${shownTime(createdAt)}  1a2b3c4d  moved: On (“Checkout page”, session s1, KEL-7)`,
    )
    expect(text).not.toContain('Z')
    await runOverseerCli(['clear', '1a2b3c4d'], c.value)
    expect(c.submit.mock.calls.at(-1)?.[0].input).toEqual({ item: entryId })
  })

  it('shows the agents, and what waits for a decision with its ids', async () => {
    const agent = { sessionId: 's1', state: 'stuck', why: 'it is idle', issueRef: 'POD-1' }
    const agents = client([agent, { sessionId: 's2', state: 'working' }])
    expect(await runOverseerCli(['agents', '--stuck'], agents.value)).toContain(
      'stuck    s1  POD-1',
    )
    expect(agents.log).toHaveBeenCalledWith({ state: 'stuck' })
    expect(await runOverseerCli(['agents', '--stuck', '--idle'], agents.value)).not.toContain('s2')
    const held = {
      entryId: 'e1',
      kind: 'held',
      body: 'Buy it?',
      why: 'A payment',
      options: ['Yes'],
    }
    const prompts = client({
      yours: [{ lines: ['- ixn_1: Tool permission: git push'] }],
      held: [held],
    })
    const text = await runOverseerCli(['prompts'], prompts.value)
    expect(text).toContain('- ixn_1: Tool permission: git push')
    expect(text).toContain('e1  held: Buy it?\n  why: A payment\n  1) Yes')
  })

  it('is a command of podium, with help of its own', async () => {
    expect(resolvePlan({}, ['overseer', 'handover', '--file', '-'], {}, false)).toEqual({
      kind: 'overseer',
      args: ['handover', '--file', '-'],
    })
    expect(await runOverseerCli(['--help'], client().value)).toBe(helpText())
  })
})
