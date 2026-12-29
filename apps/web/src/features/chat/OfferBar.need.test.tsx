import type { SessionModel } from '@podium/client-graph'
import type { SessionOffer } from '@podium/model'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { OfferBar } from './OfferBar'

const rule = vi.hoisted(() => ({ reason: null as string | null, coordinator: false }))
vi.mock('@podium/client-graph/worklist/needs-you', () => ({
  agentNeedsYou: () => rule.reason,
  agentWithCoordinator: () => rule.coordinator,
}))
vi.mock('@/app/store-worklist-pool', () => ({
  useWorklistPool: () => null,
  useWorklistPoolProjection: (read: (pool: unknown) => unknown) => read({}),
}))
vi.mock('./OfferArtifactStrip', () => ({ OfferArtifactStrip: () => null }))
vi.mock('@/features/tips', () => ({
  useTipAnchorVisible: () => undefined,
  useTipMoment: () => undefined,
  useTipUnseen: () => false,
}))

const offer: SessionOffer = {
  message: 'Retry page ready to merge',
  actions: [{ label: 'Merge', prompt: 'Merge it' }],
  createdAt: '2026-07-17T07:00:00.000Z',
}
const eyebrow = () => {
  const { container } = render(
    <OfferBar
      offer={offer}
      disabled={false}
      onAction={() => {}}
      session={{ sessionId: 's1' } as unknown as SessionModel}
    />,
  )
  return container.querySelector('.offer-card-eyebrow')?.textContent
}
afterEach(cleanup)

it('says why it needs you, in the shared words (POD-216)', () => {
  rule.reason = 'approve'
  expect(eyebrow()).toMatch(/^Needs you · approve · /)
})

it('says whose it is from the holder alone, as the change viewer draws it', () => {
  rule.reason = null
  rule.coordinator = true
  const onAction = vi.fn()
  const { container, getByTestId } = render(
    <OfferBar offer={offer} disabled={false} onAction={onAction} holder="s1" />,
  )
  expect(container.querySelector('.offer-card-eyebrow')?.textContent).toMatch(/^With coordinator/)
  // Still answerable by the person who opened it.
  fireEvent.click(getByTestId('offer-primary-action'))
  expect(onAction).toHaveBeenCalledWith('Merge it', offer.createdAt)
})

it('says so when the offer is for the coordinator above the agent', () => {
  rule.reason = null
  rule.coordinator = true
  expect(eyebrow()).toMatch(/^With coordinator · /)
})
