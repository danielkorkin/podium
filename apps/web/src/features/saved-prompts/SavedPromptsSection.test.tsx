import { fullDevice } from '@podium/client-graph/full-device-fixture'
import { MobxPool } from '@podium/client-graph/pool'
import { asRepoId, parseSavedPromptId, savedPromptId } from '@podium/model/browser'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { type ReactNode, useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeTrpc, SERVER_UNAVAILABLE_MESSAGE } from '@/app/trpc'
import { SavedPromptsSection } from './SavedPromptsSection'

const fixture = vi.hoisted(() => ({
  pool: undefined as unknown,
  submit: vi.fn(),
  trpc: undefined as unknown,
  frame: { openTakeover: vi.fn(), closeTakeover: vi.fn() },
}))
vi.mock('@/app/store-worklist-pool', () => ({ useWorklistPool: () => fixture.pool }))
vi.mock('@/features/settings/settings-frame', () => ({ useSettingsFrame: () => fixture.frame }))
vi.mock('@/features/settings/stable-access', () => ({
  useSettingsClient: () => ({
    trpc: fixture.trpc ?? { sync: { submit: { mutate: fixture.submit } } },
    owner: { principal: { userId: 'ana' } },
  }),
}))
vi.mock('@/lib/member-roster', () => ({
  useMemberRoster: () => undefined,
  memberDisplayName: (_roster: unknown, id: string) => ({ ana: 'Ana', bo: 'Bo' })[id] ?? 'Member',
}))

const site = asRepoId('repo-site')
const id = savedPromptId(null, 'spr_00000000-0000-4000-8000-000000000001')
const value = (more: object = {}) => ({
  id,
  repoId: site,
  name: 'Release notes',
  text: 'Write the notes.',
  revision: 1,
  createdBy: 'ana',
  updatedBy: 'ana',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...more,
})
const apply = (rows: readonly object[]) =>
  act(() => (fixture.pool as MobxPool).apply({ type: 'update', rows } as never))
const byBo = { name: 'Notes', text: 'Bo wrote this.', revision: 2, updatedBy: 'bo' }

function Page() {
  const [flow, setFlow] = useState<ReactNode>(null)
  fixture.frame.openTakeover.mockImplementation(({ content }) => setFlow(content))
  fixture.frame.closeTakeover.mockImplementation(() => setFlow(null))
  return flow ? <div data-testid="flow">{flow}</div> : <SavedPromptsSection />
}
const fill = (label: string, next: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value: next } })
const click = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
}
const sent = () => fixture.submit.mock.calls.map(([envelope]) => envelope)

beforeEach(() => {
  fixture.pool = fullDevice(new MobxPool({ selectedIssueId: null, coarseNow: 0 }))
  fixture.trpc = undefined
  fixture.submit.mockReset().mockResolvedValue({
    outcome: 'applied',
    result: { ok: true },
    receipt: { feedId: 'f', epoch: 'e', seq: 1 },
    replayed: false,
  })
  apply([
    { kind: 'repo', id: site, value: { id: site, name: 'website', path: '/src/site' } },
    { kind: 'savedPrompt', id, value: value() },
  ])
})
afterEach(cleanup)

it('makes a personal prompt unless a project is chosen, and says what that shares', async () => {
  render(<Page />)
  await click('New prompt')
  expect(screen.getByRole('button', { name: 'Personal' }).getAttribute('aria-pressed')).toBe('true')
  await click('Save')
  expect(screen.getByRole('alert').textContent).toBe('Enter a name.')
  fill('Name', ' Mine ')
  fill('Text', 'Do {{it}}\n')
  await click('Save')
  expect(sent()).toMatchObject([
    {
      command: 'records.savedPrompt.create',
      input: { fields: { name: 'Mine', text: 'Do {{it}}\n' } },
    },
  ])
  expect(parseSavedPromptId(sent()[0].input.id)).toEqual({ owner: 'ana' })
  expect(sent()[0].input.fields).not.toHaveProperty('repoId')

  await click('New prompt')
  await click('Project')
  expect(screen.getByText('Every member will see this prompt and can change it.')).toBeTruthy()
  fill('Name', 'Ours')
  fill('Text', 'x')
  await click('Save')
  expect(screen.getByRole('alert').textContent).toBe('Choose a project.')
})

/** The app's own client over a server that writes the first save and loses its answer. */
async function saveWithLostAnswer() {
  const bodies: { mutationId: string; command: string; input: object }[] = []
  const answer = (reply: object) =>
    new Response(JSON.stringify([{ result: { data: reply } }]), {
      headers: { 'content-type': 'application/json' },
    })
  const applied = {
    outcome: 'applied',
    result: { ok: true },
    receipt: { feedId: 'f', epoch: 'e', seq: 1 },
    replayed: false,
  }
  const replies: (() => Response)[] = []
  const send = vi.fn(async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body))[0])
    if (bodies.length === 1) throw new TypeError('Failed to fetch')
    return (replies.shift() ?? (() => answer(applied)))()
  })
  fixture.trpc = makeTrpc('http://podium.test', {
    fetch: send as unknown as typeof fetch,
    report: false,
  })
  render(<Page />)
  await click('New prompt')
  fill('Name', 'Mine')
  fill('Text', 'Do it.')
  await click('Save')
  await screen.findByText(SERVER_UNAVAILABLE_MESSAGE)
  expect((screen.getByRole('textbox', { name: 'Text' }) as HTMLTextAreaElement).value).toBe(
    'Do it.',
  )
  const conflict = () => answer({ outcome: 'rejected', refusal: { kind: 'conflict' } })
  return { bodies, refuseNext: () => replies.push(conflict) }
}
const closed = () => waitFor(() => expect(screen.queryByTestId('flow')).toBeNull())

it('keeps what was typed when the server cannot be reached, and the next try is the same write', async () => {
  const { bodies } = await saveWithLostAnswer()
  await click('Save')
  await closed()
  expect(bodies).toHaveLength(2)
  expect(bodies[1]).toEqual(bodies[0])
})

it('changes the prompt an unanswered save wrote, when the words changed since', async () => {
  const { bodies, refuseNext } = await saveWithLostAnswer()
  fill('Text', 'Do it well.')
  refuseNext()
  await click('Save')
  await closed()
  const { id } = bodies[0]?.input as { id: string }
  expect(bodies.slice(1)).toMatchObject([
    { command: 'records.savedPrompt.create', input: { id, fields: { text: 'Do it well.' } } },
    {
      command: 'records.savedPrompt.edit',
      input: { id, patch: { name: 'Mine', text: 'Do it well.' } },
      expectedRevision: 1,
    },
  ])
  expect(new Set(bodies.map((body) => body.mutationId)).size).toBe(3)
})

it('shows who wrote a project’s prompt and who changed it last', () => {
  render(<Page />)
  expect(screen.getByText('website')).toBeTruthy()
  expect(screen.getByText('By Ana')).toBeTruthy()
  apply([{ kind: 'savedPrompt', id, value: value(byBo) }])
  expect(screen.getByText('By Ana, changed by Bo')).toBeTruthy()
})

it('keeps what was typed when somebody else saved first, and shows theirs', async () => {
  render(<Page />)
  await click('Edit Release notes')
  fill('Text', 'My version.')
  fixture.submit.mockResolvedValueOnce({ outcome: 'rejected', refusal: { kind: 'conflict' } })
  await click('Save')
  expect(sent()[0]).toMatchObject({ command: 'records.savedPrompt.edit', expectedRevision: 1 })
  expect(screen.getByRole('alert').textContent).toMatch(/somebody changed this prompt first/)

  apply([{ kind: 'savedPrompt', id, value: value(byBo) }])
  const theirs = within(screen.getByRole('region', { name: 'The newer version' }))
  expect(theirs.getByText('Bo wrote this.')).toBeTruthy()
  expect(theirs.getByText('Bo changed this prompt while you were editing')).toBeTruthy()
  expect((screen.getByRole('textbox', { name: 'Text' }) as HTMLTextAreaElement).value).toBe(
    'My version.',
  )
  expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)

  await click('Keep mine, to save over it')
  await click('Save')
  expect(sent()[1]).toMatchObject({
    input: { id, patch: { name: 'Release notes', text: 'My version.' } },
    expectedRevision: 2,
  })
  expect(screen.queryByTestId('flow')).toBeNull()
})

it('takes the newer one at once when nothing was typed', async () => {
  render(<Page />)
  await click('Edit Release notes')
  apply([{ kind: 'savedPrompt', id, value: value(byBo) }])
  expect((screen.getByRole('textbox', { name: 'Text' }) as HTMLTextAreaElement).value).toBe(
    'Bo wrote this.',
  )
  expect(screen.queryByRole('region', { name: 'The newer version' })).toBeNull()
})

it('deletes after asking, and makes a prompt again that somebody else deleted', async () => {
  render(<Page />)
  await click('Edit Release notes')
  await click('Delete')
  expect(screen.getByText('Delete Release notes? It goes away for every member.')).toBeTruthy()
  await click('Delete prompt')
  expect(sent()[0]).toMatchObject({ command: 'records.savedPrompt.remove', expectedRevision: 1 })

  await click('Edit Release notes')
  fill('Text', 'Still wanted.')
  apply([{ kind: 'savedPrompt', id, value: undefined }])
  expect(screen.getByText(/deleted while it was open here/)).toBeTruthy()
  await click('Save')
  expect(sent()[1]).toMatchObject({
    command: 'records.savedPrompt.create',
    input: { fields: { repoId: site, text: 'Still wanted.' } },
  })
})
