import { OVERSEER_ANSWER_IN_SESSION } from '@podium/model'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AwayCliError, type AwayClient, awayCliMain, parseUntil, runAwayCli } from './away-cli'
import { resolvePlan } from './cli'

// No test here may reach a Podium that runs on this machine.
vi.mock('./operator-client', () => ({
  operatorIssueClient: () => {
    throw new Error('the person’s client was asked for')
  },
  workspaceExitCode: () => undefined,
}))

const POLICY = {
  questions: 'accept',
  plans: 'accept',
  permissions: 'accept',
  offers: 'accept',
  hardToUndo: 'overseer',
}
const present = {
  person: 'usr_me',
  away: false,
  policy: POLICY,
  thisTimePolicy: {},
  overseer: 'none',
  waiting: 0,
}

function client(status: object = present, result: unknown = { ok: true }, log: unknown = null) {
  const submit = vi.fn(async (_envelope: { command: string; input: unknown }) => ({
    outcome: 'applied',
    result,
    receipt: { feedId: 'f', epoch: 'e', seq: 1 },
    replayed: false,
  }))
  return {
    sent: () => submit.mock.calls.map(([one]) => [one.command, one.input]),
    value: {
      sync: { submit: { mutate: submit } },
      away: { status: { query: async () => status } },
      overseer: { log: { query: async () => log } },
    } as unknown as AwayClient,
  }
}

describe('podium away', () => {
  it('turns on with every choice for this time in the same patch', async () => {
    const c = client()
    const until = new Date(Date.now() + 86_400_000).toISOString()
    await runAwayCli(
      // biome-ignore format: one command line
      ['on', '--until', until, '--instructions', 'Release first', '--policy', 'plans=hold', '--policy', 'hard-to-undo=accept'],
      c.value,
    )
    await runAwayCli(['on'], c.value)
    const patch = (chosen: object) => ({
      id: 'usr_me',
      patch: { 'away.enabled': true, ...chosen },
    })
    expect(c.sent()).toEqual([
      [
        'records.userPreferences.edit',
        patch({
          'away.thisTime.until': until,
          'away.thisTime.instructions': 'Release first',
          'away.thisTime.policy': { plans: 'hold', hardToUndo: 'accept' },
        }),
      ],
      [
        'records.userPreferences.edit',
        patch({
          'away.thisTime.until': '',
          'away.thisTime.instructions': '',
          'away.thisTime.policy': {},
        }),
      ],
    ])
  })

  it('changes only what is named while already away', async () => {
    const c = client({ ...present, away: true, thisTimePolicy: { offers: 'hold' } })
    await runAwayCli(['on', '--until', 'none'], c.value)
    await runAwayCli(['on', '--policy', 'plans=hold'], c.value)
    expect(c.sent().map(([, input]) => (input as { patch: object }).patch)).toEqual([
      { 'away.enabled': true, 'away.thisTime.until': '' },
      { 'away.enabled': true, 'away.thisTime.policy': { offers: 'hold', plans: 'hold' } },
    ])
  })

  it('turns off, changes the lasting policy, writes and answers', async () => {
    const c = client({ ...present, away: true }, { outcome: 'heard', to: 'overseer' })
    await runAwayCli(['off'], c.value)
    await runAwayCli(['policy', 'plans=hold,offers=overseer'], c.value)
    await runAwayCli(['policy'], c.value)
    await runAwayCli(['tell', 'Hurry'], c.value)
    await runAwayCli(['answer', 'e1', '2'], c.value)
    expect(c.sent()).toEqual([
      ['records.userPreferences.edit', { id: 'usr_me', patch: { 'away.enabled': false } }],
      [
        'records.userPreferences.edit',
        { id: 'usr_me', patch: { 'away.policy.plans': 'hold', 'away.policy.offers': 'overseer' } },
      ],
      ['overseer.write', { text: 'Hurry' }],
      ['overseer.answerItem', { item: 'e1', answer: '2' }],
    ])
  })

  it('sends nothing it does not understand', async () => {
    const c = client()
    for (const argv of [
      ['leave'],
      ['on', 'now'],
      ['on', '--policy', 'payments=accept'],
      ['on', '--policy', 'plans=maybe'],
      ['on', '--until', '31d'],
      ['policy', 'plans'],
      ['tell'],
      ['answer', 'e1'],
    ])
      await expect(runAwayCli(argv, c.value)).rejects.toThrow()
    await expect(runAwayCli(['off', '--now'], c.value)).rejects.toThrow(AwayCliError)
    expect(c.sent()).toEqual([])
  })

  it('takes the end as a clock, a span or a date where the person is', () => {
    const now = new Date(2026, 11, 29, 17, 30)
    const at = (...parts: [number, number, number, number, number]) =>
      new Date(...parts).toISOString()
    expect(parseUntil('18:00', now)).toBe(at(2026, 11, 29, 18, 0))
    expect(parseUntil('09:00', now)).toBe(at(2026, 11, 30, 9, 0))
    expect(parseUntil('3h', now)).toBe(at(2026, 11, 29, 20, 30))
    expect(parseUntil('2027-01-02', now)).toBe(at(2027, 0, 2, 0, 0))
    expect(parseUntil('none', now)).toBe('')
    expect(() => parseUntil('2026-12-29T17:00', now)).toThrow('has passed')
    expect(() => parseUntil('2027-02-28', now)).toThrow('30 days')
    expect(() => parseUntil('soon', now)).toThrow('--until')
  })

  it('shows the end, the policy of this time and what waits', async () => {
    const until = '2026-12-30T18:00:00.000Z'
    const away = {
      ...present,
      away: true,
      since: '2026-12-29T18:00:00.000Z',
      until,
      thisTimePolicy: { plans: 'hold' },
      policy: { ...POLICY, plans: 'hold' },
      overseer: 'working',
      waiting: 2,
    }
    const text = await runAwayCli(['status'], client(away).value)
    expect(text).toMatch(/away mode: on since .*, until \w+,? 3[01] Dec.* \d\d:\d\d \S+/)
    expect(text).toContain('plans=hold (this time)')
    expect(text).toContain('waits for the person: 2')
    const item = {
      entryId: 'e1',
      kind: 'blocked',
      body: 'A key',
      createdAt: until,
      state: 'open',
      why: 'It is secret',
      options: ['Yes', 'No'],
    }
    const log = { items: [item], entries: [item], handover: 'All done.', endedAt: until }
    const shown = await runAwayCli(['log'], client(away, {}, log).value)
    expect(shown).toContain('e1  blocked: A key\n  why: It is secret\n  1) Yes  2) No')
    expect(shown).toContain('All done.')
    expect(await runAwayCli(['log'], client().value)).toBe('You have not been away yet.')
  })

  it('says what an overseer from before the update does, and where a terminal’s prompt is', async () => {
    const former = client({ ...present, away: true, overseer: 'from before the update' }).value
    expect(await runAwayCli(['status'], former)).toContain('it works until this time away ends')
    expect(await runAwayCli(['log'], former)).toContain('has no log')
    const item = {
      entryId: 'e1',
      kind: 'held',
      body: 'Tool permission: Bash: ls',
      createdAt: '2026-12-29T18:00:00.000Z',
      sessionId: 'ses_1',
      needs: OVERSEER_ANSWER_IN_SESSION,
    }
    const log = { items: [item], entries: [] }
    const names = { sessions: { ses_1: 'Checkout page' }, tasks: {} }
    const named = await runAwayCli(['log'], client(present, {}, { ...log, names }).value)
    expect(named).toContain('(“Checkout page”)')
    expect(named).not.toContain('ses_1')
    expect(await runAwayCli(['log'], client(present, {}, log).value)).toContain(
      `(session ses_1)\n  ${OVERSEER_ANSWER_IN_SESSION}`,
    )
  })
})

describe('podium away in an agent’s session', () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    process.exitCode = undefined
  })

  it('refuses everything but status, without a call', async () => {
    vi.stubEnv('PODIUM_NO_RELAY', '')
    vi.stubEnv('PODIUM_AGENT_RELAY', 'http://127.0.0.1:1/agent/s1')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const command of ['on', 'off', 'policy', 'log', 'tell', 'answer'])
      await awayCliMain([command, 'x', 'y'])
    expect(error.mock.calls.map(([line]) => line)).toEqual(
      Array(6).fill(
        'podium away: only the person may do this, not an agent. An agent may read `podium away status`.',
      ),
    )
    expect(process.exitCode).toBe(1)
    process.exitCode = undefined
    vi.unstubAllEnvs()
    error.mockRestore()
  })

  it('is a command of podium', () => {
    expect(resolvePlan({}, ['away', 'on', '--until', '3h'], {}, false)).toEqual({
      kind: 'away',
      args: ['on', '--until', '3h'],
    })
  })
})
