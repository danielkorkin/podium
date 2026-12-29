import {
  EMPTY_FIRST_TASK_DRAFT,
  readFirstTaskDraft,
  serializeFirstTaskDraft,
} from '@podium/client-core/first-task-draft'
import { readSentTasks } from '@podium/client-core/sent-task'
import { FIRST_TASK_ACTIVATION_DRAFT_KEY, NEW_TASK_SENT_KEY } from '@podium/client-core/ui-state'
import { LOADING } from '@podium/client-graph'
import { asIssueId, asSessionId } from '@podium/model'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  open: vi.fn(),
  edit: vi.fn(),
  launch: vi.fn(),
  spawn: vi.fn(),
  values: new Map<string, string>(),
  draftIssue: undefined as { repoPath: string } | undefined,
  kill: vi.fn(),
  navigate: vi.fn(),
  taskStartPrompt: undefined as string | symbol | undefined,
  managed: undefined as { active: { version: string } } | undefined,
}))
vi.mock('@podium/client-core/react', () => ({
  useCommands: () => ({
    sessions: { launch: state.launch, spawnDraftAgent: state.spawn, killSession: state.kill },
  }),
  useDeviceState: () => ({
    get: (key: string) => state.values.get(key) ?? null,
    set: (key: string, value: string | null) =>
      void (value === null ? state.values.delete(key) : state.values.set(key, value)),
  }),
  useUi: () => ({ navigateToSession: state.navigate }),
}))
vi.mock('@/features/worklist/cancelled-start', () => ({
  useEditFailedStart: (sessionId: string) => () => state.edit(sessionId),
}))
vi.mock('@/features/setup-agents/open-setup-agents', () => ({ openSetupAgents: state.open }))
vi.mock('@/app/store-worklist-pool', () => ({
  useWorklistPool: () => ({
    sessionObject: () => ({
      sessionId: 'failed-session',
      cwd: '/project',
      taskStartPrompt: state.taskStartPrompt,
      launch: {
        input: {
          issueId: 'issue-1',
          model: 'chosen-model',
          effort: 'high',
          draftIssue: state.draftIssue,
        },
      },
      installRecoveryHarness: {
        kind: 'codex',
        label: 'Codex',
        machine: { id: 'test-machine' },
        managed: state.managed,
      },
    }),
  }),
}))

import { InstallCurrentHarness } from './InstallCurrentHarness'

/** What New task sent for the failed start, given back when it failed. */
const returned = {
  ...EMPTY_FIRST_TASK_DRAFT,
  title: 'The whole prompt',
  attachments: [
    {
      id: 'chip',
      name: 'shot.png',
      previewUri: '',
      state: 'ready' as const,
      ref: { id: 'up_1', filename: 'shot.png', mediaType: 'image/png', kind: 'image' as const },
    },
  ],
  launchError: 'It failed.',
}

afterEach(cleanup)
beforeEach(() => {
  vi.clearAllMocks()
  state.managed = undefined
  state.taskStartPrompt = undefined
  state.draftIssue = undefined
  state.values.clear()
  state.launch.mockReturnValue({ sessionId: asSessionId('managed-session') })
})

function openPanel(): { onStart: (harness: string) => void } {
  render(
    <InstallCurrentHarness
      sessionId={asSessionId('failed-session')}
      firstPrompt="Continue the task"
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Set up a current Codex…' }))
  expect(state.open).toHaveBeenCalledTimes(1)
  return state.open.mock.calls[0]?.[0]
}

describe('too-old start recovery', () => {
  it('opens Set up agents on the harness and installs nothing itself', () => {
    const request = openPanel()
    expect(request).toMatchObject({ machineId: 'test-machine', origin: 'menu', focus: 'codex' })
    expect(state.launch).not.toHaveBeenCalled()
  })

  it('starts the same launch again when the panel hands the harness back', () => {
    openPanel().onStart('codex')
    expect(state.launch).toHaveBeenCalledWith({
      target: { path: '/project', repoPath: '/project', machineId: 'test-machine' },
      agentKind: 'codex',
      issueId: 'issue-1',
      model: 'chosen-model',
      effort: 'high',
      firstPrompt: 'Continue the task',
    })
    expect(state.kill).toHaveBeenCalledWith('failed-session')
    expect(state.navigate).toHaveBeenCalledWith('managed-session')
  })

  it('drops the failed launch’s model when the person starts another harness instead', () => {
    openPanel().onStart('claude-code')
    expect(state.launch).toHaveBeenCalledWith({
      target: { path: '/project', repoPath: '/project', machineId: 'test-machine' },
      agentKind: 'claude-code',
      issueId: 'issue-1',
      firstPrompt: 'Continue the task',
    })
  })

  it('starts a task’s own start again with the task’s texts, once they are here (POD-72)', () => {
    state.taskStartPrompt = LOADING
    const { unmount } = render(<InstallCurrentHarness sessionId={asSessionId('failed-session')} />)
    expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true)
    unmount()
    state.taskStartPrompt = 'Summary and brief'
    openPanel().onStart('codex')
    expect(state.launch).toHaveBeenCalledWith(
      expect.objectContaining({ firstPrompt: 'Summary and brief' }),
    )
  })

  it('names Podium’s copy once it is installed', () => {
    state.managed = { active: { version: '0.171.0' } }
    render(<InstallCurrentHarness sessionId={asSessionId('failed-session')} />)
    expect(screen.getByRole('button', { name: 'Start on Podium’s Codex…' })).toBeTruthy()
  })

  it('starts a New task start again with its own text and files, and lets the box go (POD-68)', () => {
    state.draftIssue = { repoPath: '/project' }
    state.spawn.mockReturnValue({
      sessionId: asSessionId('again'),
      issueId: asIssueId('iss_again'),
    })
    state.values.set(
      FIRST_TASK_ACTIVATION_DRAFT_KEY,
      serializeFirstTaskDraft({ ...returned, returnedFrom: asSessionId('failed-session') }),
    )
    openPanel().onStart('codex')
    expect(state.launch).not.toHaveBeenCalled()
    expect(state.spawn).toHaveBeenCalledWith(
      expect.objectContaining({
        agentKind: 'codex',
        firstPrompt: 'The whole prompt',
        attachments: [returned.attachments[0]?.ref],
        model: 'chosen-model',
        effort: 'high',
      }),
    )
    const box = state.values.get(FIRST_TASK_ACTIVATION_DRAFT_KEY) ?? null
    expect(readFirstTaskDraft(box).title).toBe('')
    // It can fail again: the text is kept for that.
    expect(readSentTasks(state.values.get(NEW_TASK_SENT_KEY) ?? null)).toMatchObject([
      { draft: { title: 'The whole prompt', createSessionId: 'again' } },
    ])
    expect(state.navigate).toHaveBeenCalledWith('again')
  })

  it('a start that named a secret goes back to its box, never on with a marker', () => {
    state.draftIssue = { repoPath: '/repo' }
    state.values.set(
      FIRST_TASK_ACTIVATION_DRAFT_KEY,
      serializeFirstTaskDraft({
        ...returned,
        title: 'Deploy with [secret KEY]',
        returnedFrom: asSessionId('failed-session'),
      }),
    )
    openPanel().onStart('codex')
    expect(state.spawn).not.toHaveBeenCalled()
    expect(state.launch).not.toHaveBeenCalled()
    expect(state.edit).toHaveBeenCalledWith('failed-session')
  })
})
