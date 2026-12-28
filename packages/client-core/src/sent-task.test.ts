import { asIssueId, asMutationId, asSessionId } from '@podium/model'
import { beforeEach, expect, it } from 'vitest'
import {
  EMPTY_FIRST_TASK_DRAFT,
  type FirstTaskDraft,
  persistFirstTaskDraft,
  readFirstTaskDraft,
  withoutCreateReservation,
} from './first-task-draft'
import {
  giveBackSentTask,
  keepSentTask,
  readSentTasks,
  resendReturnedTask,
  restoreWaitingTask,
  unchangedReturnedTask,
} from './sent-task'
import { FIRST_TASK_ACTIVATION_DRAFT_KEY, NEW_TASK_SENT_KEY } from './ui-state'

const values = new Map<string, string>()
const ui = {
  get: (key: string) => values.get(key) ?? null,
  set: (key: string, value: string | null) =>
    void (value === null ? values.delete(key) : values.set(key, value)),
}
const sent = (n: number): FirstTaskDraft => ({
  ...EMPTY_FIRST_TASK_DRAFT,
  title: `Task ${n}`,
  launchKind: 'draft',
  createIssueId: asIssueId(`iss_${n}`),
  createSessionId: asSessionId(`s${n}`),
  createMutationId: asMutationId(`m${n}`),
  attachments: [
    {
      id: `f${n}`,
      name: 'shot.png',
      previewUri: 'data:image/png;base64,aGVsbG8=',
      state: 'ready',
      ref: { id: `up${n}`, filename: 'shot.png', mediaType: 'image/png', kind: 'image' },
    },
  ],
})
const box = () => readFirstTaskDraft(ui.get(FIRST_TASK_ACTIVATION_DRAFT_KEY))
const kept = () => readSentTasks(ui.get(NEW_TASK_SENT_KEY))
beforeEach(() => values.clear())

it('keeps every start that waits for a machine, with image previews on the newest only', () => {
  for (let n = 1; n <= 12; n++) keepSentTask(ui, sent(n))
  expect(kept().map((row) => row.draft.title)).toHaveLength(12)
  expect(kept()[0]?.draft.attachments[0]).toMatchObject({ previewUri: '', ref: { id: 'up1' } })
  expect(kept()[11]?.draft.attachments[0]?.previewUri).toContain('data:')
})

it('waits behind newer text, then comes back with its reason', () => {
  persistFirstTaskDraft(ui, { ...EMPTY_FIRST_TASK_DRAFT, title: 'Newer' })
  keepSentTask(ui, sent(1))
  expect(giveBackSentTask(ui, sent(1), 'It failed.')).toBe(false)
  expect(box().title).toBe('Newer')
  expect(restoreWaitingTask(ui)).toBe(false)
  ui.set(FIRST_TASK_ACTIVATION_DRAFT_KEY, null)
  expect(restoreWaitingTask(ui)).toBe(true)
  expect(box()).toMatchObject({
    title: 'Task 1',
    launchError: 'It failed.',
    returnedFrom: 's1',
    createSessionId: '',
  })
  expect(kept()).toEqual([])
})

it('a retry from the failed session takes its text out of the box and keeps it again', () => {
  keepSentTask(ui, sent(1))
  giveBackSentTask(ui, sent(1), 'It failed.')
  expect(unchangedReturnedTask(ui, 's1')?.title).toBe('Task 1')
  resendReturnedTask(ui, 's1', {
    createSessionId: asSessionId('s2'),
    createIssueId: asIssueId('iss_2'),
  })
  expect(box().title).toBe('')
  expect(kept()).toMatchObject([
    { waiting: false, draft: { title: 'Task 1', createSessionId: 's2', returnedFrom: '' } },
  ])
})

it('a retry from the failed session never sends or clears text edited since', () => {
  giveBackSentTask(ui, sent(1), 'It failed.')
  persistFirstTaskDraft(ui, withoutCreateReservation({ ...box(), title: 'Something else' }))
  expect(unchangedReturnedTask(ui, 's1')).toBeUndefined()
  resendReturnedTask(ui, 's1', {
    createSessionId: asSessionId('s2'),
    createIssueId: asIssueId('iss_2'),
  })
  expect(box().title).toBe('Something else')
})
