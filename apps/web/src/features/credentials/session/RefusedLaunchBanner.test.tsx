import {
  EMPTY_FIRST_TASK_DRAFT,
  serializeFirstTaskDraft,
} from '@podium/client-core/first-task-draft'
import { FIRST_TASK_ACTIVATION_DRAFT_KEY, NEW_TASK_SENT_KEY } from '@podium/client-core/ui-state'
import { LOADING } from '@podium/client-graph'
import { credentialView } from '@podium/client-graph/test-support/credential-view.test.fixture'
import { ACCESS_REFUSAL_MESSAGES, asIssueId, asSessionId } from '@podium/model'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  startIssueSession: vi.fn(),
  spawnDraftAgent: vi.fn(),
  launch: vi.fn(),
  kill: vi.fn(),
  navigate: vi.fn(),
  issueStart: undefined as unknown,
  defaultAgent: 'claude-code',
  draftIssue: undefined as { repoPath: string; issueId: string } | undefined,
  device: new Map<string, string>(),
}))
vi.mock('@podium/client-core/react', () => ({
  useCommands: () => ({
    sessions: {
      startIssueSession: state.startIssueSession,
      spawnDraftAgent: state.spawnDraftAgent,
      launch: state.launch,
      killSession: state.kill,
    },
  }),
  useDeviceState: () => ({
    get: (key: string) => state.device.get(key) ?? null,
    set: (key: string, value: string | null) =>
      void (value === null ? state.device.delete(key) : state.device.set(key, value)),
  }),
  useUi: () => ({ navigateToSession: state.navigate }),
}))
vi.mock('@/features/worklist/cancelled-start', () => ({
  EditFailedStart: () => null,
  useEditFailedStart: () => vi.fn(),
}))
vi.mock('./SessionCredentialNotice', () => ({ useOpenCredentials: () => vi.fn() }))
vi.mock('./use-session-credentials', () => ({
  usePaneLaunchRefusal: () => undefined,
  useHarnessAccepts: () => () => [],
  useSessionCredentials: () => ({ views: undefined, custodianOf: () => undefined }),
}))
vi.mock('@/app/store-worklist-pool', () => {
  const pool = {
    sessionObject: () => ({
      sessionId: 'refused',
      issueId: 'iss_1',
      issueStart: state.issueStart,
      launch: {
        input: {
          agentKind: 'claude-code',
          cwd: '/r/.worktrees/never-made',
          machineId: 'm-1',
          issueId: 'iss_1',
          model: 'chosen-model',
          effort: 'high',
          draftIssue: state.draftIssue,
        },
      },
    }),
    model: () => ({ id: 'iss_1', storedField: () => state.defaultAgent }),
  }
  return {
    useWorklistPool: () => pool,
    useWorklistPoolProjection: (read: (p: typeof pool) => unknown) => read(pool),
  }
})

import { RefusedLaunchBanner, RefusedLaunchBannerView } from './RefusedLaunchBanner'

afterEach(cleanup)

const key = credentialView({ label: 'Work key', type: 'anthropic.api-key' })

function show(refusal: keyof typeof ACCESS_REFUSAL_MESSAGES) {
  const props = {
    refusal,
    choices: [{ view: key }],
    onRenew: vi.fn(),
    onPick: vi.fn(),
    onDismiss: vi.fn(),
  }
  render(<RefusedLaunchBannerView {...props} />)
  return props
}

describe('a start refused for its credential (coordinator note on Task 3)', () => {
  it('says the refusal and the way out, and never that a transcript is read-only', () => {
    const props = show('needs-attention')
    const bar = screen.getByRole('status')
    expect(bar.textContent).toContain('This session did not start.')
    expect(bar.textContent).toContain(ACCESS_REFUSAL_MESSAGES['needs-attention'])
    expect(bar.textContent).not.toContain('read-only')
    expect(bar.textContent).not.toContain('no longer running')
    fireEvent.click(screen.getByRole('button', { name: 'Renew' }))
    expect(props.onRenew).toHaveBeenCalled()
  })

  it('starts again on another credential the person picks', () => {
    const props = show('needs-attention')
    fireEvent.click(screen.getByRole('button', { name: 'Pick another credential' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Work key/ }))
    expect(props.onPick).toHaveBeenCalledWith(key.id)
  })

  it('offers renewal only where renewing helps', () => {
    show('not-on-this-machine')
    expect(screen.getByRole('status').textContent).toContain(
      ACCESS_REFUSAL_MESSAGES['not-on-this-machine'],
    )
    expect(screen.queryByRole('button', { name: 'Renew' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Pick another credential' })).toBeTruthy()
  })

  it('can be let go', () => {
    const props = show('revoked')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(props.onDismiss).toHaveBeenCalled()
  })
})

describe('starting again on another credential (POD-73)', () => {
  const REFUSED = asSessionId('refused')
  const NEXT = asSessionId('next')
  beforeEach(() => {
    vi.clearAllMocks()
    state.issueStart = undefined
    state.defaultAgent = 'claude-code'
    state.draftIssue = undefined
    state.device.clear()
    for (const start of [state.startIssueSession, state.launch])
      start.mockReturnValue({ sessionId: NEXT })
  })
  const pickOwnLogin = () => {
    render(<RefusedLaunchBanner sessionId={REFUSED} refusal="needs-attention" firstPrompt="held" />)
    fireEvent.click(screen.getByRole('button', { name: 'Pick another credential' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Whatever it is signed in to/ }))
  }

  it("a task's own start goes through the task again, never into the folder it planned", () => {
    state.issueStart = { kind: 'issue.begin', input: { sessionId: 'refused' } }
    pickOwnLogin()
    expect(state.startIssueSession).toHaveBeenCalledWith({
      issueId: asIssueId('iss_1'),
      mode: 'begin',
      credentialId: null,
    })
    expect(state.launch).not.toHaveBeenCalled()
    expect(state.kill).toHaveBeenCalledWith(REFUSED)
    expect(state.navigate).toHaveBeenCalledWith(NEXT)
  })

  it('keeps the agent, model and effort chosen for a task that names none', () => {
    state.issueStart = { kind: 'issue.start', input: { sessionId: 'refused' } }
    state.defaultAgent = 'auto'
    pickOwnLogin()
    expect(state.startIssueSession).toHaveBeenCalledWith({
      issueId: asIssueId('iss_1'),
      mode: 'begin',
      agentKind: 'claude-code',
      model: 'chosen-model',
      effort: 'high',
      credentialId: null,
    })
  })

  it('an agent added to a task is added again, as the agent it was', () => {
    state.issueStart = { kind: 'issue.addSession', input: { sessionId: 'refused' } }
    state.defaultAgent = 'codex'
    pickOwnLogin()
    expect(state.startIssueSession).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'agent', agentKind: 'claude-code', credentialId: null }),
    )
  })

  it('a start no task made launches in its own folder with the prompt the pane holds', () => {
    pickOwnLogin()
    expect(state.startIssueSession).not.toHaveBeenCalled()
    expect(state.launch).toHaveBeenCalledWith(
      expect.objectContaining({ firstPrompt: 'held', credentialId: null }),
    )
  })

  it('a New task start goes again with its own text and files (POD-68)', () => {
    state.draftIssue = { repoPath: '/r', issueId: 'iss_1' }
    state.spawnDraftAgent.mockReturnValue({ sessionId: NEXT, issueId: asIssueId('iss_2') })
    const file = { id: 'up_1', filename: 'a.png', mediaType: 'image/png', kind: 'image' as const }
    state.device.set(
      FIRST_TASK_ACTIVATION_DRAFT_KEY,
      serializeFirstTaskDraft({
        ...EMPTY_FIRST_TASK_DRAFT,
        title: 'The whole prompt',
        attachments: [{ id: 'f', name: 'a.png', previewUri: '', state: 'ready', ref: file }],
        launchError: 'It failed.',
        returnedFrom: REFUSED,
      }),
    )
    pickOwnLogin()
    expect(state.spawnDraftAgent).toHaveBeenCalledWith(
      expect.objectContaining({
        firstPrompt: 'The whole prompt',
        attachments: [file],
        credentialId: null,
      }),
    )
    // It left the box, and is kept in case this start fails too.
    expect(state.device.get(FIRST_TASK_ACTIVATION_DRAFT_KEY)).toBeUndefined()
    expect(state.device.get(NEW_TASK_SENT_KEY)).toContain('The whole prompt')
    expect(state.navigate).toHaveBeenCalledWith(NEXT)
  })

  it('waits for the task to be on the device', () => {
    state.issueStart = LOADING
    render(<RefusedLaunchBanner sessionId={REFUSED} refusal="needs-attention" firstPrompt="" />)
    const pick = screen.getByRole('button', { name: 'Pick another credential' })
    expect((pick as HTMLButtonElement).disabled).toBe(true)
  })
})
