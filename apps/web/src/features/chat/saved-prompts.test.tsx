import '@/test-support/mock-store-action-ports'
import '@/test-support/model-catalog-mock'
import { fullDevice } from '@podium/client-graph/full-device-fixture'
import { MobxPool } from '@podium/client-graph/pool'
import { asRepoId, asSessionId, savedPromptId } from '@podium/model/browser'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { type ComponentProps, createRef, useRef, useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SLASH_WAIT_MS } from '@/lib/slash-menu/SlashMenu'
import { ChatComposer } from './ChatComposer'

const ports = vi.hoisted(() => ({
  trpc: {} as Record<string, unknown>,
  pool: undefined as unknown,
}))
vi.mock('./use-chat-context', () => ({ useChatMentions: () => [] }))
vi.mock('@/app/store', () => ({
  readFixture: (read: (state: typeof ports) => unknown) => read(ports),
}))
vi.mock('@/app/store-worklist-pool', () => ({
  useWorklistPool: () => ports.pool,
  useWorklistPoolProjection: (_read: unknown, empty: unknown) => empty,
}))
vi.mock('@/lib/member-roster', () => ({
  useMemberRoster: () => undefined,
  memberDisplayName: (_roster: unknown, id: string) => ({ ana: 'Ana', bo: 'Bo' })[id] ?? 'Member',
}))

const [here, elsewhere] = [asRepoId('repo-here'), asRepoId('repo-elsewhere')]
const prompt = (own: number, name: string, text: string, repoId: string | null, by = 'ana') => {
  const id = savedPromptId(
    repoId === null ? 'ana' : null,
    `spr_00000000-0000-4000-8000-00000000000${own}`,
  )
  return {
    kind: 'savedPrompt',
    id,
    value: {
      id,
      repoId,
      name,
      text,
      revision: 1,
      createdBy: 'ana',
      updatedBy: by,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  }
}
const attachments = {
  attachments: [],
  dragOver: false,
  fileInputRef: createRef<HTMLInputElement>(),
  ready: () => ({ paths: [], legacyPaths: [], refs: [], tags: [], draftArtifacts: [] }),
  dropHandlers: {},
} as unknown as ComponentProps<typeof ChatComposer>['attachments']
const session = { sessionId: asSessionId('s1'), machineId: 'laptop', cwd: '/src/here' } as never
const onSend = vi.fn()

function Chat({ initial }: { initial: string }) {
  const taRef = useRef<HTMLTextAreaElement>(null)
  const [draft, setDraft] = useState(initial)
  return (
    <ChatComposer
      taRef={taRef}
      draft={draft}
      onDraftChange={setDraft}
      deliverable
      placeholder="Message the agent…"
      compact={false}
      isMobile={false}
      onSend={() => onSend(draft)}
      voice={{ supported: false, listening: false, toggle: () => {} } as never}
      attachments={attachments}
      turnRunning={false}
      canInterrupt={false}
      onInterrupt={() => {}}
      interruptError={null}
      offer={null}
      onOfferAction={async () => {}}
      onOfferDismiss={async () => {}}
      session={session}
      turnError={null}
      transcriptFreshness={null}
      offlineAsOf={null}
      autoFocusKey="s1"
      transcriptSettled
    />
  )
}
const box = () => screen.getByRole<HTMLTextAreaElement>('textbox')
const type = async (value: string, caret = value.length) => {
  await act(async () => {
    // The caret is where it is when React hears of the change, as in a browser.
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    set?.call(box(), value)
    box().setSelectionRange(caret, caret)
    fireEvent.input(box())
  })
}
const press = async (key: string, more: object = {}) => {
  await act(async () => {
    fireEvent.keyDown(box(), { key, ...more })
  })
}
const rows = () => screen.queryAllByRole('option').map((option) => option.textContent)
const selected = () => box().value.slice(box().selectionStart, box().selectionEnd)

beforeEach(() => {
  const command = {
    name: 'review',
    kind: 'skill',
    description: 'The agent’s own',
    text: '/review',
    scope: 'global',
    source: 'folder',
  }
  ports.trpc.machineQueries = {
    ask: { query: async () => ({ ok: true, answer: { commands: [command] } }) },
  }
  const pool = fullDevice(new MobxPool({ selectedIssueId: null, coarseNow: 0 }))
  pool.apply({
    type: 'update',
    rows: [
      { kind: 'repo', id: here, value: { id: here, name: 'here', path: '/src/here' } },
      { kind: 'issue', id: 'iss_1', value: { id: 'iss_1', repoId: here, seq: 1 } },
      { kind: 'session', id: 's1', value: { sessionId: 's1', issueId: 'iss_1', cwd: '/src/here' } },
      prompt(1, 'review', 'Look at {{branch}}, mostly {{area}}.', null),
      prompt(2, 'Release notes', 'Write the notes.', here, 'bo'),
      prompt(3, 'Not for here', 'x', elsewhere),
    ] as never,
  })
  ports.pool = pool
})
afterEach(() => {
  cleanup()
  onSend.mockClear()
})

it('lists mine and this project’s under the agent’s commands, the same name in both', async () => {
  render(<Chat initial="" />)
  await type('/')
  expect(rows()).toEqual([
    'reviewThe agent’s ownYour skills',
    'secretGive the agent a password, key or 1Password reference without showing it herePodium',
    'Release notesBy Ana, changed by Bo · Write the notes.This project',
    'reviewLook at {{branch}}, mostly {{area}}.Personal',
  ])
  expect(screen.getByText('Saved prompts')).toBeTruthy()
})

it('inserts the text without sending it, and Tab goes through the places to fill in', async () => {
  render(<Chat initial="" />)
  await type('/')
  await press('ArrowUp')
  await press('Enter')
  expect(box().value).toBe('Look at {{branch}}, mostly {{area}}.')
  expect(selected()).toBe('{{branch}}')
  expect(onSend).not.toHaveBeenCalled()
  expect(screen.getByText(/^branch, area · Tab/)).toBeTruthy()
  await press('Tab')
  expect(selected()).toBe('{{area}}')
  await press('Tab', { shiftKey: true })
  expect(selected()).toBe('{{branch}}')

  // One left: said, and still sent.
  await type('Look at main, mostly {{area}}.')
  expect(screen.getByText(/^area · Tab/)).toBeTruthy()
  await press('Enter')
  expect(onSend).toHaveBeenCalledWith('Look at main, mostly {{area}}.')
  await type('Look at main.')
  expect(screen.queryByText('Not filled in yet')).toBeNull()
})

it('goes in at the cursor of a message already there, and keeps the rest', async () => {
  render(<Chat initial="First. " />)
  await type('First. /rel Last.', 'First. /rel'.length)
  // The agent reads no command there, so only the saved prompts are offered.
  expect(rows()).toHaveLength(1)
  await press('Enter')
  expect(box().value).toBe('First. Write the notes. Last.')
  expect(box().selectionStart).toBe('First. Write the notes.'.length)
})

it('does not name braces that no saved prompt left', async () => {
  render(<Chat initial="" />)
  await type('Why does {{ user }} not render?')
  expect(screen.queryByText('Not filled in yet')).toBeNull()
})

it('shows the prompts after a second when the machine is slow, and holds them still', async () => {
  vi.useFakeTimers()
  try {
    let answer: (result: unknown) => void = () => {}
    const slow = vi.fn(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    ports.trpc.machineQueries = { ask: { query: slow } }
    render(<Chat initial="" />)
    await type('/')
    expect(screen.getByTestId('slash-menu-status').textContent).toBe('Loading commands…')
    await act(async () => vi.advanceTimersByTime(SLASH_WAIT_MS - 1))
    expect(rows()).toEqual([])
    await act(async () => vi.advanceTimersByTime(1))
    const prompts = rows()
    // The two prompts, under Podium's own `/secret`.
    expect(prompts).toHaveLength(3)
    expect(screen.getByText(/Commands are still loading/)).toBeTruthy()

    // The commands come later: nothing moves until the menu is opened again.
    const command = { name: 'review', kind: 'skill', text: '/review', description: 'Own' }
    await act(async () =>
      answer({
        ok: true,
        answer: { commands: [{ ...command, scope: 'global', source: 'folder' }] },
      }),
    )
    expect(rows()).toEqual(prompts)
    expect(screen.getByText(/Type \/ again for commands/)).toBeTruthy()
    await type('')
    await type('/')
    expect(rows()).toHaveLength(4)
    expect(rows()[0]).toBe('reviewOwnYour skills')
  } finally {
    vi.useRealTimers()
  }
})

it('shows the prompts at once, and why the commands are missing, when the machine is offline', async () => {
  ports.trpc.machineQueries = {
    ask: { query: async () => ({ ok: false, reason: 'machine-offline', message: '' }) },
  }
  render(<Chat initial="" />)
  await type('/')
  expect(rows()).toHaveLength(3)
  expect(screen.getByText(/The machine is offline/)).toBeTruthy()
})
