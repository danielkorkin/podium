import type { MachineId } from '@podium/model'
import { describe, expect, it, vi } from 'vitest'
import { MachineQueryRefused } from './machine-queries'
import { readUsageHistory, UsageHistoryShared } from './usage-summary'

const answer = { hostname: 'h', sampledAt: '2026-12-30T00:00:00.000Z', buckets: [] }

function deps(over: { members?: boolean; mayRead?: boolean; ask?: () => Promise<unknown> } = {}) {
  const ask = vi.fn(over.ask ?? (async () => answer))
  return {
    ask,
    deps: {
      queries: { ask },
      store: {
        machineLinks: { machineIds: async () => ['m1'] },
        machines: {
          listMachines: async () => [
            { id: 'm1' as MachineId, serviceAssignment: { agentExecution: true } },
          ],
        },
        users: { hasSeveralMembers: async () => over.members ?? false },
      },
      linkedHere: () => true,
      privateAccess: { mayReadMachineFiles: async () => over.mayRead ?? true },
      userId: 'u1',
      timeZone: 'Europe/Paris',
    } as unknown as Parameters<typeof readUsageHistory>[0],
  }
}

describe('readUsageHistory', () => {
  it("asks the machine for days in the caller's zone", async () => {
    const f = deps()
    expect(await readUsageHistory(f.deps)).toEqual(answer)
    expect(f.ask).toHaveBeenCalledWith(expect.objectContaining({ kind: 'usage.history' }), 'm1', {
      timeZone: 'Europe/Paris',
    })
  })

  it('never asks where the answer would hold somebody else’s usage', async () => {
    const shared = deps({ members: true })
    await expect(readUsageHistory(shared.deps)).rejects.toBeInstanceOf(UsageHistoryShared)
    expect(shared.ask).not.toHaveBeenCalled()

    const denied = deps({ mayRead: false })
    expect(await readUsageHistory(denied.deps)).toEqual({ hostname: '', buckets: [] })
    expect(denied.ask).not.toHaveBeenCalled()
  })

  it('reports a machine that did not answer instead of an empty history', async () => {
    const refusing = (reason: 'unknown-kind' | 'timeout') =>
      readUsageHistory(
        deps({
          ask: async () => {
            throw new MachineQueryRefused(reason)
          },
        }).deps,
      )
    await expect(refusing('unknown-kind')).rejects.toThrow(/Update Podium/)
    await expect(refusing('timeout')).rejects.toThrow(/did not answer/)
  })
})
