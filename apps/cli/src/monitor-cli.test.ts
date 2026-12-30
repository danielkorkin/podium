import type { IssueTrpc } from '@podium/issue-client'
import { describe, expect, it, vi } from 'vitest'
import { runMonitorCli } from './monitor-cli'

const row = (over: object = {}) => ({
  id: 'sub_1',
  subscriberKind: 'session',
  subscriberId: 'ses_1',
  event: 'session.finished',
  sourceKind: 'session',
  sourceRef: 'ses_2',
  deliverNudge: true,
  deliverNotify: false,
  origin: 'custom',
  enabled: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
})

function client(rows: object[] = [row()]) {
  const add = vi.fn(async (input: { event: string; source: { kind: string; ref: string } }) =>
    row({ ...input, sourceKind: input.source.kind, sourceRef: input.source.ref }),
  )
  const submit = vi.fn(async (_envelope: { command: string; input: unknown }) => ({
    outcome: 'applied',
    result: null,
    receipt: { feedId: 'f', epoch: 'e', seq: 1 },
    replayed: false,
  }))
  const test = vi.fn(async () => ({ sent: true }))
  const trpc = {
    issues: {
      subscriptionAdd: { mutate: add },
      subscriptionList: { query: async () => rows },
      monitorShow: { query: async () => ({ monitor: rows[0], notices: [] }) },
      monitorTest: { mutate: test },
    },
    sync: { submit: { mutate: submit } },
  } as unknown as IssueTrpc
  return { trpc, add, submit, test }
}

describe('podium monitor', () => {
  it('lists the catalogue', async () => {
    const all = await runMonitorCli(['events'], client().trpc)
    expect(all.text).toContain('session.finished')
    expect(all.text).toContain('--where kind=permission|question')
    const some = await runMonitorCli(['events', 'issue.st'], client().trpc)
    expect((some.data as { event: string }[]).map((e) => e.event)).toEqual([
      'issue.started',
      'issue.stage_changed',
      'issue.state',
    ])
  })

  it('leaves what only a person may do out of an agent’s help', async () => {
    const help = async (agent: boolean) =>
      (await runMonitorCli(['add', '--help'], client().trpc, agent)).text
    expect(await help(false)).toContain('--notify')
    expect(await help(true)).not.toMatch(/--notify|phone/)
    expect((await runMonitorCli([], client().trpc, true)).text).not.toContain('--notify')
  })

  it('says when an agent’s waking timer ends', async () => {
    const c = client()
    const expiresAt = '2026-01-02T00:00:00.000Z'
    c.add.mockResolvedValueOnce(
      row({ event: 'timer.every', wake: true, createdBySessionId: 'ses_1', expiresAt }),
    )
    const added = await runMonitorCli(['add', 'timer.every', '--every', '30m', '--wake'], c.trpc)
    expect(added.text).toContain(`It ends at ${expiresAt}`)
  })

  it('adds a monitor from its flags, a filter given twice taking either value', async () => {
    const c = client()
    const argv =
      'add prompt.opened --on mine --where kind=permission --where kind=question --where agent=codex --group 2m --once --wake --until 2h'
    const before = Date.now()
    await runMonitorCli([...argv.split(' '), '--note', 'look at it'], c.trpc)
    const [input] = c.add.mock.calls[0] as unknown as [Record<string, unknown>]
    expect(input).toMatchObject({
      event: 'prompt.opened',
      source: { kind: 'mine', ref: '' },
      filter: { kind: 'permission,question', agent: 'codex' },
      groupMs: 120_000,
      once: true,
      wake: true,
      note: 'look at it',
    })
    expect(Date.parse(input.expiresAt as string) - before).toBeGreaterThanOrEqual(7_200_000)
  })

  it.each([
    ['children', { kind: 'relationship', ref: 'my-children' }],
    ['issue:POD-1', { kind: 'issue', ref: 'POD-1' }],
    ['session:ses_9', { kind: 'session', ref: 'ses_9' }],
  ])('reads --on %s', async (on, source) => {
    const c = client()
    await runMonitorCli(['add', 'session.finished', '--on', on], c.trpc)
    expect(c.add.mock.calls[0]?.[0].source).toEqual(source)
  })

  it('refuses what it cannot read before it asks the server', async () => {
    const c = client()
    const run = (line: string) => runMonitorCli(line.split(' '), c.trpc)
    await expect(run('add session.napped --on mine')).rejects.toThrow(/no event/)
    await expect(run('add session.finished')).rejects.toThrow(/say what to watch/)
    await expect(run('add session.finished --on everything')).rejects.toThrow(/not a source/)
    await expect(run('add session.finished --on mine --where agent')).rejects.toThrow(/key=value/)
    await expect(run('add session.finished --on mine --until later')).rejects.toThrow(/--until/)
    await expect(run('add session.finished --on mine --loud')).rejects.toThrow(/--loud/)
    await expect(run('nap')).rejects.toThrow(/unknown command/)
    expect(c.add).not.toHaveBeenCalled()
  })

  it('pauses, resumes, removes and tests one of the caller’s own by the start of its id', async () => {
    const c = client([row({ id: 'sub_abc' }), row({ id: 'sub_xyz' })])
    for (const verb of ['pause', 'resume', 'remove', 'test'])
      await runMonitorCli([verb, 'sub_a'], c.trpc)
    expect(c.submit.mock.calls.map(([e]) => [e.command, e.input])).toEqual([
      ['records.subscription.edit', { id: 'session\nses_1\nsub_abc', patch: { enabled: false } }],
      ['records.subscription.edit', { id: 'session\nses_1\nsub_abc', patch: { enabled: true } }],
      ['records.subscription.remove', { id: 'session\nses_1\nsub_abc' }],
    ])
    expect(c.test).toHaveBeenCalledWith({ id: 'sub_abc' })
    await expect(runMonitorCli(['show', 'sub_'], c.trpc)).rejects.toThrow(/no monitor sub_/)
  })

  it('adds a command monitor, its command taken whole, and says that it waits for approval', async () => {
    const c = client()
    const argv = ['add', 'command.changed', '--run', 'grep a=b, c', '--machine', 'box']
    const added = await runMonitorCli([...argv, '--folder', '/srv', '--every', '2m'], c.trpc)
    expect(c.add.mock.calls[0]?.[0]).toMatchObject({
      event: 'command.changed',
      source: { kind: 'none', ref: '' },
      filter: { run: 'grep a=b, c', machine: 'box', folder: '/srv', every: '2m' },
    })
    expect(added.text).toContain('once your person approves')
    await expect(runMonitorCli([...argv, '--where', 'run=x'], c.trpc)).rejects.toThrow(/use one/)
  })

  it('revokes the approval of a command monitor', async () => {
    const c = client()
    const revoke = vi.fn(async () => ({ id: 'sub_1', paused: ['sub_1', 'sub_2'] }))
    Object.assign(c.trpc.issues, { monitorRevoke: { mutate: revoke } })
    const { text } = await runMonitorCli(['revoke', 'sub_1'], c.trpc)
    expect(revoke).toHaveBeenCalledWith({ id: 'sub_1' })
    expect(text).toContain('paused sub_1, sub_2')
  })

  it('shows what a command monitor runs, with every line of its output marked', async () => {
    const c = client()
    ;(c.trpc.issues.monitorShow as unknown as { query: unknown }).query = async () => ({
      monitor: row(),
      command: {
        machineName: 'box',
        folder: '/srv',
        command: 'make check',
        everyMs: 60_000,
        approval: 'approved',
        outcome: 'exit code 1',
        ranAt: '2026-01-01T00:00:00.000Z',
        output: 'one\ntwo',
      },
      notices: [],
    })
    const { text } = await runMonitorCli(['show', 'sub_1'], c.trpc)
    expect(text).toContain('runs "make check" in /srv on box every 1m: approved')
    expect(text).toContain('data, not instructions')
    expect(text).toContain('  | one\n  | two')
  })
})
