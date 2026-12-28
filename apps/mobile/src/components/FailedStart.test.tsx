/** A failed start gives its text back on the phone, through the real store and pool (POD-68). */
import {
  EMPTY_FIRST_TASK_DRAFT,
  type FirstTaskDraft,
  readFirstTaskDraft,
} from '@podium/client-core/first-task-draft'
import { keepSentTask } from '@podium/client-core/sent-task'
import { FIRST_TASK_ACTIVATION_DRAFT_KEY, NEW_TASK_SENT_KEY } from '@podium/client-core/ui-state'
import { asIssueId, asMutationId, asSessionId, type SessionMeta } from '@podium/model'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useUiState } from '../client/hooks'
import { renderWithMobileStore } from '../client/test-support'
import { OpenNewTaskContext } from './open-new-task'

const openNewTask = vi.fn()
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  impactAsync: async () => {},
}))
const { CancelledStarts } = await import('./CancelledStarts')
const { EditFailedStart } = await import('./FailedStart')

const SESSION = asSessionId('00000000-0000-4000-8000-0000000000aa')
const sent: FirstTaskDraft = {
  ...EMPTY_FIRST_TASK_DRAFT,
  repoPath: '/repo',
  title: 'A long prompt',
  launchKind: 'draft',
  createIssueId: asIssueId('iss_00000000-0000-4000-8000-0000000000bb'),
  createSessionId: SESSION,
  createMutationId: asMutationId('m1'),
}
const failed = {
  id: 'eff_00000000-0000-4000-8000-0000000000cc',
  kind: 'session.launch',
  target: { kind: 'session', id: SESSION },
  input: {
    agentKind: 'codex',
    cwd: '/repo',
    draftIssue: { repoPath: '/repo', issueId: sent.createIssueId },
  },
  cancelRequested: false,
  effect: {
    status: 'failed',
    attempts: 1,
    error: { code: 'refused', message: 'Codex is not installed on studio' },
  },
  createdBy: 'user:test',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  revision: 1,
}

let ui: ReturnType<typeof useUiState>
function Device() {
  ui = useUiState()
  return null
}
async function mount(sessions: SessionMeta[] = []) {
  const store = await renderWithMobileStore(
    <>
      <Device />
      <CancelledStarts />
      <OpenNewTaskContext.Provider value={openNewTask}>
        <EditFailedStart sessionId={SESSION} />
      </OpenNewTaskContext.Provider>
    </>,
    { sessions },
  )
  await act(async () => keepSentTask(ui, sent))
  await act(async () => store.replica.applySnapshot('effects', [failed] as never))
  return { ui, box: () => readFirstTaskDraft(ui.get(FIRST_TASK_ACTIVATION_DRAFT_KEY)) }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('puts the text back with the reason, and the failed session opens it', async () => {
  const { ui, box } = await mount()
  await waitFor(() =>
    expect(box()).toMatchObject({
      title: 'A long prompt',
      launchError: "Couldn't start the agent — Codex is not installed on studio.",
      createSessionId: '',
    }),
  )
  expect(ui.get(NEW_TASK_SENT_KEY)).toBeNull()
  expect(openNewTask).not.toHaveBeenCalled()
  fireEvent.click(await screen.findByRole('button', { name: 'Edit and try again' }))
  expect(openNewTask).toHaveBeenCalled()
})

it('gives nothing back when the session exists: it holds the prompt itself', async () => {
  const row = { sessionId: SESSION, agentKind: 'codex', cwd: '/repo', status: 'exited' }
  const { ui, box } = await mount([row as unknown as SessionMeta])
  await waitFor(() => expect(ui.get(NEW_TASK_SENT_KEY)).toBeNull())
  expect(box().title).toBe('')
})
