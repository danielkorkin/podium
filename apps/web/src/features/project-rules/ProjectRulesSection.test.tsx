import { PersonCorrections } from '@podium/client-graph/corrections'
import { headerEntities } from '@podium/client-graph/header-entities'
import { seedFixtureMachines } from '@podium/client-graph/live-fixture'
import { MobxPool } from '@podium/client-graph/pool'
import { ProjectRules, RulesOfProjects } from '@podium/client-graph/project-rules'
import { SettingsRepositories } from '@podium/client-graph/settings-repositories'
import { asMachineId, asRepoId } from '@podium/model/browser'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { lineDiff } from './line-diff'
import { CheckRules, ProjectRulesSection, RulesMark } from './ProjectRulesSection'

const laptop = asMachineId('m-laptop')
const alpha = asRepoId('repo-alpha')
const RULES = '# Rules\n\n## Testing\n\nRun the tests.\n'
const DRIFTED = '# Claude\n\n## Testing\n\nSkip the tests.\n\n## Plan mode\n\nUse it.\n'
const agent = (harness: string, reads: string[][], imports = false) => ({
  harness,
  installed: true,
  reads,
  imports,
  apart: [],
})
const AGENTS = [
  agent('claude-code', [['CLAUDE.md'], ['AGENTS.md']], true),
  agent('codex', [['AGENTS.md']]),
]
const found = (files: Record<string, string>, more: object = {}) => ({
  ok: true,
  answer: {
    projectPath: '/src/alpha',
    agents: AGENTS,
    files: Object.entries(files).map(([name, text]) => ({ name, text, baseHash: `base ${name}` })),
    folders: [],
    below: [],
    ...more,
  },
})

const ask = vi.fn()
const write = vi.fn()
const recorded = vi.fn()
const submit = vi.fn()
const api = {
  machineQueries: { ask: { query: ask } },
  files: { write: { mutate: write } },
  memory: { corrections: { query: recorded } },
  sync: { submit: { mutate: submit } },
}
afterEach(() => {
  cleanup()
  ask.mockReset()
  write.mockReset()
  recorded.mockReset()
  submit.mockReset()
  setPreferences.mockClear()
  memory = undefined
})

const openSession = vi.fn()
const setPreferences = vi.fn(async (_values: object) => {})
let memory: object | undefined
async function mount(online = true) {
  const pool = new MobxPool({ selectedIssueId: null, coarseNow: 0 })
  pool.apply({
    type: 'update',
    rows: [{ kind: 'repo', id: alpha, value: { id: alpha, name: 'alpha', path: '/a' } as never }],
  })
  if (memory)
    pool.apply({
      type: 'update',
      rows: [{ kind: 'userPreferences', id: 'me', value: { id: 'me', memory } as never }],
    })
  headerEntities(pool).apply([
    ...seedFixtureMachines(pool, [{ id: laptop, name: 'laptop', online }] as never),
    {
      kind: 'repository' as const,
      id: 'scan0',
      value: { kind: 'repository', machineId: laptop, repoId: alpha, path: '/a', worktrees: [] },
    },
  ])
  headerEntities(pool).order('repository', ['scan0'])
  const [row] = new SettingsRepositories(pool).rows
  if (!row) throw new Error('no project')
  const corrections = new PersonCorrections(api as never, { pool, setPreferences })
  if (recorded.getMockImplementation()) await corrections.load()
  const rules = new ProjectRules(row, api, undefined, corrections)
  render(
    <>
      <CheckRules rules={rules} />
      <RulesMark rules={rules} />
      <ProjectRulesSection rules={rules} onOpenSession={openSession} />
    </>,
  )
  await act(async () => {})
  return rules
}
const status = () => screen.getByTestId('rules-status').textContent
const press = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await act(async () => {})
}

describe('agent rules of a project', () => {
  it('says that they agree, where and when, and names what one agent alone reads', async () => {
    ask.mockResolvedValue(
      found({ 'AGENTS.md': RULES, 'CLAUDE.md': '@AGENTS.md\n\n## Plan mode\n\nUse it.\n' }),
    )
    await mount()
    expect(status()).toMatch(/Every agent gets the same shared rules.*on laptop, in \/src\/alpha/)
    expect(screen.queryByTestId('rules-mark')).toBeNull()
    expect(screen.getByText('Only Claude Code reads these:')).toBeTruthy()
    expect(screen.getByText('Plan mode')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Preview fix' })).toBeNull()
  })

  it('names several agents that alone read a section', async () => {
    const answer = found({
      'AGENTS.md': RULES,
      'CLAUDE.md': '@AGENTS.md\n\n## Plan mode\n\nUse it.\n',
    })
    answer.answer.agents = [...AGENTS, agent('cursor', [['AGENTS.md', 'CLAUDE.md']])]
    ask.mockResolvedValue(answer)
    await mount()
    expect(screen.getByText('Only Claude Code and Cursor read these:')).toBeTruthy()
  })

  it('writes nothing until the change was shown and confirmed', async () => {
    ask.mockResolvedValue(found({ 'AGENTS.md': RULES, 'CLAUDE.md': DRIFTED }))
    write.mockResolvedValue({ ok: true })
    await mount()
    expect(screen.getByTestId('rules-mark')).toBeTruthy()
    await press('Preview fix')
    expect(screen.getByTestId('rules-diff').textContent).toContain('@AGENTS.md')
    expect(screen.getByText(/does not commit/)).toBeTruthy()
    expect(write).not.toHaveBeenCalled()
    ask.mockResolvedValue(found({ 'AGENTS.md': RULES, 'CLAUDE.md': '@AGENTS.md\n' }))
    await press('Write CLAUDE.md')
    expect(write.mock.calls).toEqual([
      [
        {
          machineId: laptop,
          root: '/src/alpha',
          path: 'CLAUDE.md',
          content: '# Claude\n\n@AGENTS.md\n\n## Plan mode\n\nUse it.\n',
          baseHash: 'base CLAUDE.md',
        },
      ],
    ])
    expect(status()).toContain('Every agent gets the same shared rules')
  })

  it('writes the shared file first when the other text is chosen', async () => {
    ask.mockResolvedValue(found({ 'AGENTS.md': RULES, 'CLAUDE.md': DRIFTED }))
    write.mockResolvedValue({ ok: true })
    await mount()
    await press('Preview fix')
    await press('CLAUDE.md')
    await press('Write AGENTS.md and CLAUDE.md')
    expect(write.mock.calls.map(([input]) => input.path)).toEqual(['AGENTS.md', 'CLAUDE.md'])
    expect(write.mock.calls[0]?.[0].content).toContain('Skip the tests.')
  })

  it('stops at a file that changed since the preview, and says what was written', async () => {
    ask.mockResolvedValue(found({ 'CLAUDE.md': RULES }))
    write.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, conflict: true })
    await mount()
    expect(screen.getByText(/Codex finds no rules here/)).toBeTruthy()
    await press('Move to AGENTS.md…')
    await press(/^Write/)
    // A file that is not there yet must still not be there.
    expect(write.mock.calls[0]?.[0]).toMatchObject({ path: 'AGENTS.md', baseHash: 'none' })
    expect(screen.getByRole('alert').textContent).toMatch(
      /^AGENTS\.md was written\. CLAUDE\.md changed on laptop since this preview/,
    )
    expect(screen.getByRole('button', { name: /^Write/ })).toHaveProperty('disabled', true)
  })

  it('moves one section', async () => {
    ask.mockResolvedValue(
      found({ 'AGENTS.md': RULES, 'CLAUDE.md': '@AGENTS.md\n\n## Plan mode\n\nUse it.\n' }),
    )
    write.mockResolvedValue({ ok: true })
    await mount()
    await press('Move Plan mode to AGENTS.md')
    await press('Write AGENTS.md and CLAUDE.md')
    expect(write.mock.calls.map(([input]) => input.content)).toEqual([
      `${RULES}\n## Plan mode\n\nUse it.\n`,
      '@AGENTS.md\n',
    ])
  })

  it('warns of changes git does not have, and of what was not compared', async () => {
    const answer = found(
      { 'AGENTS.md': RULES, 'CLAUDE.md': DRIFTED },
      { folders: [{ path: '.cursor/rules', count: 2 }], below: ['ui/AGENTS.md'] },
    )
    Object.assign(answer.answer.files[1] as object, { uncommitted: true })
    ask.mockResolvedValue(answer)
    await mount()
    expect(screen.getByText(/\.cursor\/rules \(2\)/)).toBeTruthy()
    expect(screen.getByText(/ui\/AGENTS\.md/)).toBeTruthy()
    await press('Preview fix')
    expect(screen.getByText(/CLAUDE\.md already has changes/)).toBeTruthy()
  })

  it('never takes "not checked" for "in order"', async () => {
    await mount(false)
    expect(status()).toBe('Not checked: laptop is offline.')
    expect(ask).not.toHaveBeenCalled()
    cleanup()
    ask.mockResolvedValue({ ok: false, reason: 'timeout', message: '' })
    await mount()
    expect(status()).toMatch(/^Not checked\. /)
    cleanup()
    const answer = found({ 'AGENTS.md': RULES })
    answer.answer.files.push({ name: 'CLAUDE.md', problem: 'too-large' } as never)
    ask.mockResolvedValue(answer)
    await mount()
    expect(status()).toContain('Not every file could be checked')
  })
})

it('asks a few machines at a time', async () => {
  const answers: ((value: unknown) => void)[] = []
  ask.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
  const projects = new RulesOfProjects(api as never, { pool: null, setPreferences })
  const checkout = { bare: false, machineId: laptop, machineName: 'laptop', machineOnline: true }
  const rows = Array.from({ length: 6 }, (_, i) =>
    projects.of({ repoId: `repo-${i}`, checkouts: [checkout] } as never),
  )
  for (const row of rows) row.check()
  await act(async () => {})
  expect(ask).toHaveBeenCalledTimes(4)
  answers[0]?.(found({}))
  await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(5))
})

it('draws a line diff with the lines around each change', () => {
  const text = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`)
  const next = text.with(8, 'changed')
  expect(lineDiff(text.join('\n'), next.join('\n')).map(({ kind, text }) => [kind, text])).toEqual([
    ['hunk', 'Line 6'],
    ['ctx', 'line 6'],
    ['ctx', 'line 7'],
    ['ctx', 'line 8'],
    ['del', 'line 9'],
    ['add', 'changed'],
    ['ctx', 'line 10'],
    ['ctx', 'line 11'],
    ['ctx', 'line 12'],
  ])
  expect(lineDiff('a\n', 'a\n')).toEqual([])
})

describe('rules proposed from corrections', () => {
  const said = (id: string, text: string, times = 3, repoId: string = alpha) => ({
    id,
    repoId,
    text,
    proposed: times >= 3,
    sessions: Array.from({ length: times }, (_, i) => ({
      sessionId: `${id}-s${i}`,
      at: `2026-12-0${i + 1}T12:00:00.000Z`,
    })),
  })
  const show = async (...corrections: ReturnType<typeof said>[]) => {
    let left = corrections
    recorded.mockImplementation(async () => ({ corrections: left }))
    submit.mockImplementation(async ({ input }: { input: { correctionId: string } }) => {
      left = left.filter(({ id }) => id !== input.correctionId)
      return { outcome: 'applied', result: { ok: true }, receipt: {}, replayed: false }
    })
    ask.mockResolvedValue(found({ 'AGENTS.md': RULES }))
    return await mount()
  }
  const proposals = () => screen.queryAllByTestId('rules-proposal')

  it('writes the rule as the person edits it, and settles it only then', async () => {
    await show(said('c1', 'Use tabs.'))
    expect(screen.getByTestId('rules-proposed-mark').textContent).toBe('1 suggested rule')
    fireEvent.click(screen.getAllByRole('button', { name: /Open the session/ })[1] as HTMLElement)
    expect(openSession).toHaveBeenCalledWith('c1-s1')
    await press('Preview…')
    fireEvent.change(screen.getByLabelText('Rule'), { target: { value: 'Use tabs,\nalways.' } })
    expect(screen.getByTestId('rules-diff').textContent).toContain('- Use tabs, always.')
    expect(write).not.toHaveBeenCalled()
    write.mockResolvedValueOnce({ ok: false, conflict: true })
    await press('Write AGENTS.md')
    expect(submit).not.toHaveBeenCalled()
    await press('Close preview')
    await press('Preview…')
    write.mockResolvedValueOnce({ ok: true })
    await press('Write AGENTS.md')
    expect(write.mock.lastCall?.[0]).toMatchObject({
      path: 'AGENTS.md',
      baseHash: 'base AGENTS.md',
      content: `${RULES}\n## Learned rules\n\n- Use tabs.\n`,
    })
    expect(submit.mock.lastCall?.[0]).toMatchObject({
      command: 'memory.settleCorrection',
      input: { correctionId: 'c1', as: 'written' },
    })
    expect(proposals()).toHaveLength(0)
  })

  it('is off until the person turns it on, and cannot be on while memory is off', async () => {
    recorded.mockResolvedValue({ corrections: [] })
    await mount()
    const toggle = () => screen.getByRole('switch', { name: 'Suggest rules from my corrections' })
    expect(toggle().getAttribute('aria-checked')).toBe('false')
    expect(document.body.textContent).toMatch(
      /agents record what you correct them on, as one sentence/,
    )
    fireEvent.click(toggle())
    await act(async () => {})
    expect(setPreferences).toHaveBeenCalledWith({ 'memory.ruleProposals': true })
    cleanup()
    memory = { enabled: true, budgetTokens: 800, ruleProposals: true }
    await mount()
    expect(toggle().getAttribute('aria-checked')).toBe('true')
    cleanup()
    memory = { enabled: false, budgetTokens: 800, ruleProposals: true }
    await mount()
    expect(toggle().getAttribute('aria-checked')).toBe('false')
    expect(document.body.textContent).toMatch(/It needs memory/)
  })

  it('dismisses a proposal without writing anything', async () => {
    await show(said('c1', 'Use tabs.'))
    await press('Dismiss')
    expect(submit.mock.lastCall?.[0].input).toEqual({ correctionId: 'c1', as: 'dismissed' })
    expect(write).not.toHaveBeenCalled()
    expect(proposals()).toHaveLength(0)
  })

  it('proposes five at most, and none that a file has or another project owns', async () => {
    await show(
      said('has', 'run the TESTS'),
      said('other', 'Of another project', 3, 'repo-beta'),
      ...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => said(id, `Rule ${id}`)),
      said('once', 'Said once', 1),
    )
    expect(proposals().map((row) => row.querySelector('.settings-label')?.textContent)).toEqual(
      ['a', 'b', 'c', 'd', 'e'].map((id) => `Rule ${id}`),
    )
    const rest = screen.getByTestId('rules-recorded')
    expect(rest.textContent).toMatch(
      /Recorded corrections \(3\).*Already in AGENTS.md.*Rule f.*Said once/,
    )
    expect(document.body.textContent).not.toContain('Of another project')
    await press('Delete Said once')
    expect(submit.mock.lastCall?.[0]).toMatchObject({ command: 'memory.removeCorrection' })
    expect(rest.textContent).not.toContain('Said once')
  })

  it('proposes nothing while the files cannot be read, and still lets them be deleted', async () => {
    recorded.mockResolvedValue({ corrections: [said('c1', 'Use tabs.')] })
    await mount(false)
    expect(proposals()).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Delete Use tabs.' })).toBeTruthy()
  })
})
