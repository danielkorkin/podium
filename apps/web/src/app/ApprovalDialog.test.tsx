// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ApprovalDialog } from './ApprovalDialog'

const state = vi.hoisted(() => ({ op: {} as object, records: {} as Record<string, unknown> }))
vi.mock('./shell-data', () => ({
  useShellApprovals: () => [
    {
      id: 'e1',
      revision: 1,
      approvalRequest: { sessionId: 's1', machineId: 'm1', issueId: 'i1', op: state.op },
    },
  ],
  useShellActions: () => ({ navigateToSession: () => {}, decideApproval: async () => {} }),
}))
vi.mock('./store-worklist-pool', () => ({
  useWorklistPool: () => ({ model: (entity: string) => state.records[entity] }),
}))
afterEach(cleanup)

const command = {
  kind: 'monitor-command',
  userId: 'u1',
  machineId: 'm1',
  machineName: 'studio',
  folder: '/work/app',
  command: 'echo <b>hi</b> \u202e',
  everyMs: 90_000,
}

it('names the agent and its task, and shows a monitor’s command as text by itself (POD-165)', () => {
  state.op = command
  state.records = {
    session: { sessionId: 's1', agentKind: 'codex', name: 'Checkout page', title: '' },
    issue: { displayRef: 'KEL-7', title: 'Checkout page' },
    machine: { name: 'studio' },
  }
  const { container } = render(<ApprovalDialog />)
  expect(container.textContent).toContain('Agent “Checkout page” (KEL-7) wants to:')
  const shown = container.querySelector('pre')?.textContent
  expect(shown).toContain('echo <b>hi</b>')
  expect(shown).not.toContain('\u202e')
  expect(container.querySelector('dl')?.textContent).toBe(
    'Runsevery 90 sMachinestudioFolder/work/app',
  )
})

it('calls the overseer what it is, whatever its session is titled', () => {
  state.op = command
  state.records = { session: { sessionId: 's1', agentKind: 'codex', title: '', role: 'overseer' } }
  const { container } = render(<ApprovalDialog />)
  expect(container.textContent).toContain('“Overseer”')
  expect(container.textContent).not.toContain('New session')
})

it('keeps the machine of any other request, and says so when the agent is not known', () => {
  state.op = { kind: 'stop' }
  state.records = { machine: { name: 'studio' } }
  const { container } = render(<ApprovalDialog />)
  expect(container.textContent).toContain('An agent (studio) wants to:')
})
