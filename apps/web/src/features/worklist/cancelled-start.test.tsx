// @vitest-environment happy-dom
/** A START CANCELLED WHILE MY RULES CHOOSE GIVES ITS TEXT BACK (POD-59). */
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
import { CancelledStarts } from './cancelled-start'
import { useNewTask } from './new-task'
import { closeNewTaskOverlay, newTaskOverlayOrigin } from './new-task-overlay'

const h = vi.hoisted(() => ({
  values: null as unknown as Map<string, string>,
  launches: null as unknown as Map<string, { status: string; inFlight: boolean }>,
  toast: vi.fn(),
  ui: {} as Record<string, unknown>,
  kill: vi.fn(async () => {}),
}))
h.values = observable.map<string, string>()
h.launches = observable.map<string, { status: string; inFlight: boolean }>()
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
  useWorklistPool: () => ({ sessionObject: (id: string) => ({ launch: h.launches.get(id) }) }),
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
const launchIs = (id: string, status: string) =>
  act(() =>
    runInAction(
      () => void h.launches.set(id, { status, inFlight: ['pending', 'running'].includes(status) }),
    ),
  )
function Shell() {
  const { startNewTask } = useNewTask()
  return (
    <>
      <CancelledStarts />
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
