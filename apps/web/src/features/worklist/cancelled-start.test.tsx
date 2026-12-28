// @vitest-environment happy-dom
/** A START THAT WAS CANCELLED, OR FAILED, GIVES ITS TEXT BACK (POD-59, POD-68). */
import { keepSentTask } from '@podium/client-core/sent-task'
import { FIRST_TASK_ACTIVATION_DRAFT_KEY, NEW_TASK_SENT_KEY } from '@podium/client-core/ui-state'
import { asIssueId, asMutationId, asSessionId } from '@podium/model'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { observable, runInAction } from 'mobx'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  EMPTY_FIRST_TASK_DRAFT,
  type FirstTaskDraft,
  persistFirstTaskDraft,
  readFirstTaskDraft,
} from '@/features/setup/first-task-draft'
import { CancelledStarts, EditFailedStart } from './cancelled-start'
import { useNewTask } from './new-task'
import { closeNewTaskOverlay, newTaskOverlayOrigin } from './new-task-overlay'

type Launch = { status: string; inFlight: boolean; error?: { message: string } }
const h = vi.hoisted(() => ({
  values: null as unknown as Map<string, string>,
  launches: null as unknown as Map<string, Launch>,
  /** Sessions whose row the server wrote. */
  rows: null as unknown as Set<string>,
  toast: vi.fn(),
  ui: {} as Record<string, unknown>,
  kill: vi.fn(async () => {}),
}))
h.values = observable.map<string, string>()
h.launches = observable.map<string, Launch>()
h.rows = observable.set<string>()
const ui = {
  get: (key: string) => h.values.get(key) ?? null,
  set: (key: string, value: string | null) =>
    runInAction(() => void (value === null ? h.values.delete(key) : h.values.set(key, value))),
}
vi.mock('sonner', () => ({ toast: h.toast }))
vi.mock('@podium/client-core/react', () => ({
  useDeviceState: () => ui,
  useUiValue: (key: string) => h.ui[key],
  useCommands: () => ({ sessions: { killSession: h.kill } }),
}))
vi.mock('@/app/model-inputs', () => ({ useRuntimeUiValue: (key: string) => ui.get(key) }))
vi.mock('@/app/store-worklist-pool', () => ({
  useWorklistPool: () => ({
    sessionObject: (id: string) => {
      const launch = h.launches.get(id)
      return { launch, status: launch && !launch.inFlight ? 'exited' : 'starting' }
    },
    spawnPlaceholders: () => ({ has: (id: string) => h.launches.has(id) && !h.rows.has(id) }),
    resident: (_: string, id: string) => (h.rows.has(id) ? 'resident' : 'absent'),
  }),
}))

const image = {
  id: 'chip',
  name: 'shot.png',
  previewUri: '',
  state: 'ready' as const,
  ref: { id: 'up_1', filename: 'shot.png', mediaType: 'image/png', kind: 'image' as const },
}
const sent = (n: number, title: string): FirstTaskDraft => ({
  ...EMPTY_FIRST_TASK_DRAFT,
  repoPath: '/p',
  machineId: 'studio',
  title,
  attachments: [image],
  launchKind: 'draft',
  createIssueId: asIssueId(`iss_${n}`),
  createSessionId: asSessionId(`s${n}`),
  createMutationId: asMutationId(`m${n}`),
})
const box = () => readFirstTaskDraft(ui.get(FIRST_TASK_ACTIVATION_DRAFT_KEY))
const launchIs = (id: string, status: string, message?: string) =>
  act(() =>
    runInAction(
      () =>
        void h.launches.set(id, {
          status,
          inFlight: ['pending', 'running'].includes(status),
          ...(message ? { error: { message } } : {}),
        }),
    ),
  )
function Shell() {
  const { startNewTask } = useNewTask()
  return (
    <>
      <CancelledStarts />
      <EditFailedStart sessionId={asSessionId('s1')} />
      <button type="button" onClick={() => startNewTask()}>
        New task
      </button>
    </>
  )
}

beforeEach(() => {
  h.ui = {
    view: 'workspace',
    selectedIssueId: 'iss_1',
    setView: vi.fn(),
    setPane: vi.fn(),
    setSelectedIssueId: vi.fn(),
  }
})
afterEach(() => {
  cleanup()
  closeNewTaskOverlay()
  runInAction(() => {
    h.values.clear()
    h.launches.clear()
    h.rows.clear()
  })
  vi.clearAllMocks()
})

it('reopens the box with the same text, project and attachments', () => {
  keepSentTask(ui, sent(1, 'A long prompt'))
  launchIs('s1', 'running')
  render(<Shell />)
  expect(box().title).toBe('')
  expect(newTaskOverlayOrigin()).toBeNull()

  launchIs('s1', 'cancelled')
  expect(box()).toMatchObject({
    title: 'A long prompt',
    repoPath: '/p',
    machineId: 'studio',
    attachments: [image],
    // A new start gets its own ids: the cancelled record keeps the old ones.
    launchKind: '',
    createSessionId: '',
  })
  expect(newTaskOverlayOrigin()).not.toBeNull()
  expect(h.kill).toHaveBeenCalledWith('s1')
  expect(ui.get(NEW_TASK_SENT_KEY)).toBeNull()
})

it('works after a reload in the middle of the choice', () => {
  keepSentTask(ui, sent(1, 'A long prompt'))
  render(<Shell />)
  cleanup()
  launchIs('s1', 'cancelled')
  render(<Shell />)
  expect(box().title).toBe('A long prompt')
})

it('never overwrites newer text: the cancelled text waits for the box to be free', () => {
  keepSentTask(ui, sent(1, 'Cancelled words'))
  persistFirstTaskDraft(ui, { ...EMPTY_FIRST_TASK_DRAFT, title: 'Newer words' })
  render(<Shell />)
  launchIs('s1', 'cancelled')
  expect(box().title).toBe('Newer words')
  expect(newTaskOverlayOrigin()).toBeNull()
  expect(h.toast).toHaveBeenCalledWith(expect.stringContaining('newer text'))

  fireEvent.click(screen.getByText('New task'))
  expect(box().title).toBe('Newer words')
  closeNewTaskOverlay()
  ui.set(FIRST_TASK_ACTIVATION_DRAFT_KEY, null)
  fireEvent.click(screen.getByText('New task'))
  expect(box()).toMatchObject({ title: 'Cancelled words', attachments: [image] })
  expect(ui.get(NEW_TASK_SENT_KEY)).toBeNull()
})

it('puts the text back without moving me when I am on another task', () => {
  h.ui.selectedIssueId = 'elsewhere'
  keepSentTask(ui, sent(1, 'A long prompt'))
  render(<Shell />)
  launchIs('s1', 'cancelled')
  expect(box().title).toBe('A long prompt')
  expect(newTaskOverlayOrigin()).toBeNull()
  expect(h.ui.setSelectedIssueId).not.toHaveBeenCalled()
  expect(h.toast).toHaveBeenCalledWith('Start cancelled. Its text is back in New task.')
})

it('lets go of the text once the start ran', () => {
  keepSentTask(ui, sent(1, 'A long prompt'))
  render(<Shell />)
  launchIs('s1', 'succeeded')
  expect(box().title).toBe('')
  expect(ui.get(NEW_TASK_SENT_KEY)).toBeNull()
  expect(h.kill).not.toHaveBeenCalled()
})

it('keeps attachments, with the text, when the box is closed and opened again', () => {
  persistFirstTaskDraft(ui, {
    ...EMPTY_FIRST_TASK_DRAFT,
    title: 'Half written',
    attachments: [image],
  })
  render(<Shell />)
  fireEvent.click(screen.getByText('New task'))
  expect(box()).toMatchObject({ title: 'Half written', attachments: [image] })
})

const WHY = 'Codex is not installed on studio'
const editButton = () => screen.queryByRole('button', { name: 'Edit and try again' })

it('puts a failed start back in the box with its reason, and opens nothing by itself', () => {
  keepSentTask(ui, sent(1, 'A long prompt'))
  launchIs('s1', 'running')
  render(<Shell />)
  expect(editButton()).toBeNull()

  launchIs('s1', 'failed', WHY)
  expect(box()).toMatchObject({
    title: 'A long prompt',
    repoPath: '/p',
    attachments: [image],
    launchError: `Couldn't start the agent — ${WHY}.`,
    createSessionId: '',
  })
  expect(ui.get(NEW_TASK_SENT_KEY)).toBeNull()
  // The failed session, with its error, stays on screen and says it all.
  expect(newTaskOverlayOrigin()).toBeNull()
  expect(h.kill).not.toHaveBeenCalled()
  expect(h.toast).not.toHaveBeenCalled()

  act(() => fireEvent.click(editButton()!))
  expect(newTaskOverlayOrigin()).not.toBeNull()
  expect(box().launchError).toContain(WHY)
})

it.each(['expired', 'unknown'])('gives the text back after a start that ended %s', (status) => {
  keepSentTask(ui, sent(1, 'A long prompt'))
  render(<Shell />)
  launchIs('s1', status)
  expect(box().title).toBe('A long prompt')
})

it('New task shows the text of a failed start with its reason', () => {
  h.ui.selectedIssueId = 'elsewhere'
  keepSentTask(ui, sent(1, 'A long prompt'))
  render(<Shell />)
  launchIs('s1', 'failed', WHY)
  expect(h.toast).toHaveBeenCalledWith('A start failed. Its text is back in New task.')
  fireEvent.click(screen.getByText('New task'))
  expect(box()).toMatchObject({ title: 'A long prompt', attachments: [image] })
  expect(box().launchError).toContain(WHY)
})

it('a failed start never overwrites newer text, and keeps its own until the box is free', () => {
  keepSentTask(ui, sent(1, 'Failed words'))
  persistFirstTaskDraft(ui, { ...EMPTY_FIRST_TASK_DRAFT, title: 'Newer words' })
  render(<Shell />)
  launchIs('s1', 'failed', WHY)
  act(() => fireEvent.click(editButton()!))
  expect(box().title).toBe('Newer words')
  expect(h.toast).toHaveBeenLastCalledWith('New task has newer text. Start or clear that first.')
  expect(newTaskOverlayOrigin()).toBeNull()

  act(() => ui.set(FIRST_TASK_ACTIVATION_DRAFT_KEY, null))
  act(() => fireEvent.click(editButton()!))
  expect(box().title).toBe('Failed words')
})

it('gives nothing back when the session exists: it holds the prompt itself', () => {
  runInAction(() => void h.rows.add('s1'))
  keepSentTask(ui, sent(1, 'A long prompt'))
  render(<Shell />)
  launchIs('s1', 'failed', WHY)
  expect(box().title).toBe('')
  expect(ui.get(NEW_TASK_SENT_KEY)).toBeNull()
})

it('starting the text again replaces the failed session', () => {
  keepSentTask(ui, sent(1, 'A long prompt'))
  render(<Shell />)
  launchIs('s1', 'failed', WHY)
  launchIs('s2', 'pending')
  act(() =>
    keepSentTask(ui, {
      ...box(),
      ...sent(2, 'An edited prompt'),
      returnedFrom: box().returnedFrom,
    }),
  )
  expect(h.kill).toHaveBeenCalledWith('s1')
  expect(h.kill).not.toHaveBeenCalledWith('s2')
})
