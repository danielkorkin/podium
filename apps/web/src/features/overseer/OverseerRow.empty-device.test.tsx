// @vitest-environment happy-dom
/** The sidebar row over a device that holds only what a real start loads (POD-165). */
import { overseerRowId } from '@podium/model/browser'
import { screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { mountOnEmptyDevice } from '@/test-support/empty-device'
import { OverseerRow } from './OverseerRow'

vi.mock(
  '@/app/store-worklist-pool',
  async () => (await import('@/test-support/empty-device')).emptyDevicePoolHooks,
)
vi.mock('@podium/client-core/react', async (original) =>
  (await import('@/test-support/empty-device')).emptyDeviceCoreHooks(
    await original<typeof import('@podium/client-core/react')>(),
  ),
)

const ME = 'u-ada'
const RUNS = `overseerRun.ofOwner{"ownerUserId":"${ME}"}`

const mounted = async (away: boolean, kind: string, state = 'open') => {
  const device = await mountOnEmptyDevice(<OverseerRow />, {
    world: (server) => {
      server.put('userPreferences', ME, { userId: ME, 'away.enabled': away })
      server.put('overseerRun', overseerRowId(ME, 'r1'), {
        runId: 'r1',
        ownerUserId: ME,
        startedAt: '2026-11-11T08:00:00Z',
        starts: 1,
      })
      server.put('overseerEntry', overseerRowId(ME, 'e1'), {
        entryId: 'e1',
        runId: 'r1',
        ownerUserId: ME,
        kind,
        state,
        body: 'Which price?',
        createdAt: '2026-11-11T08:05:00Z',
      })
    },
  })
  await device.untilIdle()
  return {
    text: screen.getByTestId('overseer-row').textContent,
    asked: device.requestedKeys(),
  }
}

describe('the Overseer row', () => {
  it.each([
    ['blocked', 'open', 'OverseerNeeds you'],
    ['blocked', 'answered', 'OverseerAway'],
    ['held', 'open', 'OverseerAway'],
  ])('says "Needs you" in place of "Away" only while something is blocked: %s, %s', async (kind, state, text) => {
    expect((await mounted(true, kind, state)).text).toBe(text)
  })

  it('says nothing while the person is here, and loads no runs for it', async () => {
    const { text, asked } = await mounted(false, 'blocked')
    expect(text).toBe('Overseer')
    expect(asked).not.toContain(RUNS)
  })
})
