// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectCommandsSection, readOverrides } from './project-commands'

const state = vi.hoisted(() => ({ trpc: {} as Record<string, unknown> }))
vi.mock('@/features/settings/stable-access', () => ({ useSettingsTrpc: () => state.trpc }))
vi.mock('../settings-receipt', () => ({ settingsReceipt: vi.fn() }))
afterEach(cleanup)

describe('a person’s own project commands', () => {
  it('reads empty text as none, and says what is wrong with the rest', () => {
    expect(readOverrides('  ')).toEqual({ ok: true, value: null })
    expect(readOverrides('{"setup":"x"}')).toEqual({ ok: true, value: { setup: 'x' } })
    expect(readOverrides('{')).toMatchObject({ ok: false })
    expect(readOverrides('{"copy":["../x"]}')).toMatchObject({
      ok: false,
      error: expect.stringContaining('copy.0'),
    })
  })

  it('saves what was typed, and takes back approvals', async () => {
    const mutate = vi.fn(async (_envelope: { command: string; input: unknown }) => ({
      outcome: 'applied',
      result: null,
    }))
    state.trpc = {
      projectCommands: { get: { query: vi.fn(async () => ({ overrides: null, approvals: 1 })) } },
      sync: { submit: { mutate } },
    }
    render(<ProjectCommandsSection repoId="repo-1" name="app" />)
    const box = screen.getByLabelText('Command overrides for app') as HTMLTextAreaElement
    await waitFor(() => expect(box.disabled).toBe(false))
    // Read before anything is typed: an override shows in the commands of a task.
    expect(screen.getByText(/Everyone who can see a task can read what you type here/)).toBeTruthy()
    fireEvent.change(box, { target: { value: '{"setup":"mine"}' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mutate.mock.calls[0]?.[0]).toMatchObject({
        command: 'projectCommands.setOverrides',
        input: { repoId: 'repo-1', overrides: { setup: 'mine' } },
      }),
    )
    const forget = screen.getByRole('button', { name: 'Forget' }) as HTMLButtonElement
    await waitFor(() => expect(forget.disabled).toBe(false))
    fireEvent.click(forget)
    await waitFor(() =>
      expect(mutate.mock.calls[1]?.[0]).toMatchObject({
        command: 'projectCommands.forgetApprovals',
      }),
    )
  })
})
