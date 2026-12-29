// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApprovedCommandsSection } from './overseer'

const state = vi.hoisted(() => ({ trpc: {} as Record<string, unknown> }))
vi.mock('@/features/settings/stable-access', () => ({ useSettingsTrpc: () => state.trpc }))
vi.mock('../settings-receipt', () => ({ settingsReceipt: vi.fn() }))
afterEach(cleanup)

const approved = (hash: string, command: string, monitors: number) => ({
  hash: hash.repeat(64),
  machineId: 'm1',
  machineName: 'studio',
  folder: '/work/app',
  command,
  everyMs: 90_000,
  approvedAt: '2026-11-11T08:00:00Z',
  monitors,
})

describe('the commands a person approved for monitors (POD-165)', () => {
  it('draws a command as text, with what does not show spelled out', async () => {
    const query = async () => [approved('a', 'echo <img src=x> \u202e hidden', 1)]
    state.trpc = { monitorCommands: { approved: { query } } }
    const { container } = render(<ApprovedCommandsSection />)
    const code = await waitFor(() => {
      const found = container.querySelector('code')
      if (found === null) throw new Error('not loaded')
      return found
    })
    expect(code.textContent).toContain('<img src=x>')
    expect(code.textContent).not.toContain('\u202e')
    expect(code.querySelector('img')).toBeNull()
    expect(screen.getByText(/studio · \/work\/app · every 90 s · 1 monitor$/)).toBeTruthy()
  })

  it('withdraws one by its content, also when no monitor is left', async () => {
    let list = [approved('a', 'make check', 1), approved('b', 'make lint', 0)]
    const mutate = vi.fn(async (_envelope: { command: string; input: unknown }) => {
      list = list.slice(0, 1)
      return {
        outcome: 'applied',
        result: { paused: [] },
        receipt: { feedId: 'f', epoch: 'e', seq: 1 },
        replayed: false,
      }
    })
    state.trpc = {
      monitorCommands: { approved: { query: async () => list } },
      sync: { submit: { mutate } },
    }
    render(<ApprovedCommandsSection />)
    expect(await screen.findByText(/no monitor uses it now/)).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Withdraw' })[1] as HTMLElement)
    await waitFor(() => expect(screen.queryByText('make lint')).toBeNull())
    expect(mutate.mock.calls[0]?.[0]).toMatchObject({
      command: 'monitorCommands.withdraw',
      input: { hash: 'b'.repeat(64) },
    })
    expect(screen.getByText('make check')).toBeTruthy()
  })
})
