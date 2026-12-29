/** Plan mode's two controls in the chat (POD-120): the plan to approve, and the menu that asks for one. */
import { pendingInteractionCard } from '@podium/client-core/values'
import type { SessionId } from '@podium/model'
import type { PendingInteractionWire } from '@podium/protocol'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PlanModeMenu } from '@/lib/PlanModeMenu'
import { PlanApprovalCard } from './PlanApprovalCard'

afterEach(cleanup)

const ASK = (autoAcceptOffered = false) =>
  ({
    id: 'plan-1',
    sessionId: 's1' as SessionId,
    kind: 'plan-approval',
    payload: { v: 1, plan: '# Stream it\n\n1. Read in pages.', autoAcceptOffered },
    askedAt: '2026-12-01T00:00:00.000Z',
    source: 'sdk-callback',
    answerable: 'structured',
  }) as PendingInteractionWire

function planCard(autoAcceptOffered = false, answer = vi.fn(async () => ({ ok: true }) as never)) {
  const card = pendingInteractionCard(ASK(autoAcceptOffered))
  render(
    <PlanApprovalCard
      card={card}
      plan={card.plan!}
      sessionId={'s1' as SessionId}
      answerSession={answer}
    />,
  )
  const sent = () => answer.mock.calls.map((call) => (call as unknown[])[1])
  return { answer, sent }
}
const reply = (answer: object) => ({ via: 'interaction', interactionId: 'plan-1', answer })

describe('a plan to approve', () => {
  it('shows the plan as a document and approves it', async () => {
    const { sent } = planCard()
    // The test DOM's sanitiser drops the heading tag; the list shows it was rendered.
    expect(screen.getByLabelText('The plan').textContent).toContain('Stream it')
    expect(screen.getByText('Read in pages.').tagName).toBe('LI')
    expect(screen.queryByText('Approve, accept all edits')).toBeNull()
    fireEvent.click(screen.getByText('Approve and build'))
    await waitFor(() =>
      expect(sent()).toEqual([reply({ kind: 'plan-approval', decision: 'approve' })]),
    )
  })

  it('accepts every edit only when the agent offered it', async () => {
    const { sent } = planCard(true)
    fireEvent.click(screen.getByText('Approve, accept all edits'))
    await waitFor(() =>
      expect(sent()).toEqual([
        reply({ kind: 'plan-approval', decision: 'approve', autoAcceptEdits: true }),
      ]),
    )
  })

  it('sends back what to change', async () => {
    const { sent } = planCard()
    fireEvent.click(screen.getByText('Request changes'))
    const field = screen.getByLabelText('What to change in the plan')
    expect(document.activeElement).toBe(field)
    fireEvent.change(field, { target: { value: ' keep the old name ' } })
    fireEvent.click(screen.getByText('Send changes'))
    await waitFor(() =>
      expect(sent()).toEqual([
        reply({ kind: 'plan-approval', decision: 'reject', feedback: 'keep the old name' }),
      ]),
    )
  })

  it('has nothing to press once an answer is on its way', () => {
    const card = {
      ...pendingInteractionCard(ASK()),
      actions: [],
      note: 'Answer sent, waiting for laptop.',
    }
    render(
      <PlanApprovalCard
        card={card}
        plan="Read in pages."
        sessionId={'s1' as SessionId}
        answerSession={vi.fn()}
      />,
    )
    expect(screen.getByRole('status').textContent).toBe('Answer sent, waiting for laptop.')
    expect(screen.queryAllByRole('button')).toEqual([])
  })

  it('says why an answer was not taken, and can be pressed again', async () => {
    const { answer } = planCard(
      false,
      vi.fn(async () => ({ ok: false, reason: 'Already answered.' }) as never),
    )
    fireEvent.click(screen.getByText('Approve and build'))
    expect((await screen.findByRole('alert')).textContent).toBe('Already answered.')
    fireEvent.click(screen.getByText('Approve and build'))
    await waitFor(() => expect(answer).toHaveBeenCalledTimes(2))
  })
})

describe('the plan menu', () => {
  it('names the choice in force and reports another', async () => {
    const onChange = vi.fn()
    render(
      <TooltipProvider>
        <PlanModeMenu value="review" onChange={onChange} />
      </TooltipProvider>,
    )
    const chip = screen.getByRole('button', { name: 'Plan mode: Plan first' })
    fireEvent.click(chip)
    const rows = await screen.findAllByRole('menuitemradio')
    expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false'])
    fireEvent.click(screen.getByTestId('plan-mode-auto'))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('auto')
  })
})
