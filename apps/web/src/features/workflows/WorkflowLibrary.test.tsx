import { OPERATOR_WORKFLOW_RIGHTS, workflowCommands } from '@podium/client-core/workflow-commands'
import type { WorkflowsSource } from '@podium/client-graph/use-workflows'
import type { WorkflowDetailWire } from '@podium/protocol'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TargetKind } from './targets'
import { WorkflowLibrary } from './WorkflowLibrary'

/** The picker's own reads are targets.test.tsx's job: here it is a plain choice. */
vi.mock('./target-picker', () => ({
  TargetName: ({ kind, id }: { kind: TargetKind; id: string }) => `${kind} named ${id}`,
  TargetPicker: ({ id, onChange }: { id?: string; onChange: (id: string) => void }) => (
    <button type="button" id={id} onClick={() => onChange('picked')}>
      Pick
    </button>
  ),
}))

afterEach(cleanup)

function step(title: string) {
  return { id: title, title, instructions: '', completionGuidance: '' }
}

function detail(
  version: number,
  instructions = `Instructions ${version}`,
  steps: WorkflowDetailWire['revisions'][number]['steps'] = [step(`Step ${version}`)],
  id = 'workflow',
): WorkflowDetailWire {
  return {
    workflow: {
      id,
      name: 'Workflow',
      description: '',
      scope: 'global',
      scopeRef: null,
      latestRevisionId: `${id}-rev-${version}`,
      latestVersion: version,
      archivedAt: null,
      createdAt: '2026-10-09T00:00:00.000Z',
      updatedAt: '2026-10-09T00:00:00.000Z',
    },
    revisions: [
      {
        id: `${id}-rev-${version}`,
        workflowId: id,
        version,
        instructions,
        steps,
        createdAt: '2026-10-09T00:00:00.000Z',
        publishedAt: null,
      },
    ],
  }
}

function source(
  detail: WorkflowDetailWire,
  dispatch = vi.fn<WorkflowsSource['dispatch']>().mockResolvedValue(true),
): WorkflowsSource {
  return {
    workflows: [detail.workflow],
    detail,
    selectedId: detail.workflow.id,
    bindings: [],
    profiles: [],
    runs: [],
    loading: false,
    error: null,
    notice: null,
    showHistory: false,
    select: vi.fn(),
    setShowHistory: vi.fn(),
    dispatch,
  }
}

function editor(
  initial = detail(1),
  dispatch = vi.fn<WorkflowsSource['dispatch']>().mockResolvedValue(true),
) {
  const view = render(
    <WorkflowLibrary source={source(initial, dispatch)} rights={OPERATOR_WORKFLOW_RIGHTS} />,
  )
  return {
    dispatch,
    update(next: WorkflowDetailWire) {
      view.rerender(
        <WorkflowLibrary source={source(next, dispatch)} rights={OPERATOR_WORKFLOW_RIGHTS} />,
      )
    },
    get instructions() {
      return screen.getByRole('textbox', { name: 'Instructions (Markdown)' }) as HTMLTextAreaElement
    },
    get steps() {
      const toggle = screen.queryByRole('button', { name: 'Edit as JSON' })
      if (toggle) fireEvent.click(toggle)
      return screen.getByRole('textbox', { name: 'Steps as JSON' }) as HTMLTextAreaElement
    },
  }
}

describe('workflow editor version conflicts', () => {
  it('keeps both unsaved texts and offers saving them as the next version', async () => {
    const view = editor()
    fireEvent.change(view.instructions, { target: { value: 'My instructions' } })
    const mine = JSON.stringify([step('My step')])
    fireEvent.change(view.steps, { target: { value: mine } })
    view.update(detail(2))

    expect(view.instructions.value).toBe('My instructions')
    expect(view.steps.value).toBe(mine)
    expect(screen.getByRole('status').textContent).toContain('Version 2 was saved meanwhile')
    expect(screen.queryByRole('button', { name: 'Save new version' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save mine as the next version' }))

    await waitFor(() =>
      expect(view.dispatch).toHaveBeenCalledWith(workflowCommands.revise, {
        workflowId: 'workflow',
        instructions: 'My instructions',
        steps: [step('My step')],
      }),
    )
    view.update(detail(3, 'My instructions', [step('My step')]))
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
    expect(view.instructions.value).toBe('My instructions')
    view.update(detail(4))
    expect(view.instructions.value).toBe('Instructions 4')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('discards both texts and loads the latest new version without a write', () => {
    const view = editor()
    fireEvent.change(view.instructions, { target: { value: 'Mine' } })
    fireEvent.change(view.steps, { target: { value: 'unfinished JSON' } })
    view.update(detail(2))
    view.update(detail(3))

    expect(screen.getByRole('status').textContent).toContain('Version 3 was saved meanwhile')
    fireEvent.click(screen.getByRole('button', { name: 'Discard mine and load version 3' }))
    expect(view.instructions.value).toBe('Instructions 3')
    expect(view.steps.value).toBe(JSON.stringify([step('Step 3')], null, 2))
    expect(view.dispatch).not.toHaveBeenCalled()
    expect(screen.queryByRole('status')).toBeNull()
    view.update(detail(4))
    expect(view.instructions.value).toBe('Instructions 4')
    expect(view.steps.value).toBe(JSON.stringify([step('Step 4')], null, 2))
  })

  it('silently follows a new version when neither field has been edited', () => {
    const view = editor()
    view.update(detail(2))
    expect(view.instructions.value).toBe('Instructions 2')
    expect(view.steps.value).toBe(JSON.stringify([step('Step 2')], null, 2))
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save mine as the next version' })).toBeNull()
  })

  it('keeps both buffers when only steps are dirty', () => {
    const view = editor()
    fireEvent.change(view.steps, { target: { value: '["my step"]' } })
    view.update(detail(2))
    expect(view.instructions.value).toBe('Instructions 1')
    expect(view.steps.value).toBe('["my step"]')
    expect(screen.getByRole('status')).toBeTruthy()
  })

  it('keeps the draft and conflict choices after a refused save', async () => {
    const dispatch = vi.fn<WorkflowsSource['dispatch']>().mockResolvedValue(false)
    const view = editor(detail(1), dispatch)
    fireEvent.change(view.instructions, { target: { value: 'Mine' } })
    view.update(detail(2))
    fireEvent.click(screen.getByRole('button', { name: 'Save mine as the next version' }))
    await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: 'Save mine as the next version' })
          .hasAttribute('disabled'),
      ).toBe(false),
    )
    expect(view.instructions.value).toBe('Mine')
    expect(screen.getByRole('button', { name: 'Discard mine and load version 2' })).toBeTruthy()
  })

  it('does not replace typing on a same-head refresh or publish', () => {
    const view = editor()
    fireEvent.change(view.instructions, { target: { value: 'Mine' } })
    const published = detail(1)
    published.revisions[0]!.publishedAt = '2026-10-09T01:00:00.000Z'
    view.update(published)
    expect(view.instructions.value).toBe('Mine')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('opens a fresh draft when switching workflows', () => {
    const view = editor()
    fireEvent.change(view.instructions, { target: { value: 'Mine' } })
    view.update(detail(2))
    view.update(detail(1, 'Another workflow', [], 'other-workflow'))
    expect(view.instructions.value).toBe('Another workflow')
    expect(view.steps.value).toBe('[]')
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('who follows a workflow', () => {
  const published = (): WorkflowDetailWire => {
    const next = detail(1)
    next.revisions[0]!.publishedAt = '2026-10-09T01:00:00.000Z'
    return next
  }
  const giveTo = async (choice: string) => {
    fireEvent.click(screen.getByRole('combobox', { name: 'Give this workflow to' }))
    const option = await screen.findByRole('option', { name: choice })
    fireEvent.pointerDown(option)
    fireEvent.click(option)
  }

  it('gives it to a picked task, never to a typed id', async () => {
    const view = editor()
    const assign = screen.getByRole('button', { name: 'Use this workflow' })
    expect(assign.hasAttribute('disabled')).toBe(true)
    expect(screen.queryByRole('textbox', { name: /ID/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Task' }))
    fireEvent.click(assign)
    await waitFor(() =>
      expect(view.dispatch).toHaveBeenCalledWith(workflowCommands.assign, {
        targetKind: 'issue',
        targetId: 'picked',
        revisionId: 'workflow-rev-1',
      }),
    )
  })

  it('asks for a published version before it becomes a default for everything', async () => {
    const view = editor()
    await giveTo('Everything')
    const assign = screen.getByRole('button', { name: 'Use this workflow' })
    expect(assign.hasAttribute('disabled')).toBe(true)
    expect(screen.getByText(/Publish version 1 first/)).toBeTruthy()
    view.update(published())
    expect(assign.hasAttribute('disabled')).toBe(false)
    expect(screen.queryByText(/Publish version 1 first/)).toBeNull()
  })

  it('lists what follows one by name', () => {
    render(
      <WorkflowLibrary
        source={{
          ...source(published()),
          bindings: [
            {
              id: 'issue:iss-1',
              targetKind: 'issue',
              targetId: 'iss-1',
              revisionId: 'workflow-rev-1',
              updatedAt: '2026-10-09T00:00:00.000Z',
              revision: { version: 1, workflowId: 'workflow', workflow: { name: 'Workflow' } },
            },
          ],
        }}
        rights={OPERATOR_WORKFLOW_RIGHTS}
      />,
    )
    expect(screen.getByText('issue named iss-1')).toBeTruthy()
    expect(screen.getByText('Workflow, version 1')).toBeTruthy()
  })
})

describe('a first workflow', () => {
  it('starts from one example, which fills the form in', async () => {
    const dispatch = vi.fn<WorkflowsSource['dispatch']>().mockResolvedValue(true)
    render(
      <WorkflowLibrary
        source={{ ...source(detail(1), dispatch), workflows: [], detail: null, selectedId: null }}
        rights={OPERATOR_WORKFLOW_RIGHTS}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'New workflow' }))
    fireEvent.click(screen.getByRole('button', { name: 'Fill it in' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create workflow' }))
    await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1))
    expect(dispatch.mock.calls[0]?.[1]).toMatchObject({
      name: 'Bug fix with a test first',
      scope: 'global',
      steps: [{ id: 'reproduce' }, { id: 'fix' }, { id: 'review' }],
    })
  })

  it('says which step is wrong instead of sending it', () => {
    const view = editor()
    fireEvent.change(view.steps, { target: { value: '[{"id":"a","title":"A"},{"id":"b"}]' } })
    expect(screen.getByText('Step 2 needs a valid “title”.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save new version' }).hasAttribute('disabled')).toBe(
      true,
    )
  })
})
