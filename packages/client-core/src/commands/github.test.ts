import { asMachineId } from '@podium/model'
import { expect, it, vi } from 'vitest'
import { createGitHubCommands } from './github'

function setup(answer: unknown, machine: string | undefined = 'studio') {
  const query = vi.fn(async (_input: unknown, _options?: unknown) => answer)
  const commands = createGitHubCommands({
    api: { machineQueries: { ask: { query } } },
    fileMachine: () => (machine === undefined ? undefined : asMachineId(machine)),
    machineName: () => 'Studio',
  } as never)
  return { commands, query }
}

it('asks the named machine, or the one that holds the checkout', async () => {
  const { commands, query } = setup({ ok: true, answer: { branches: [], more: false } })
  await commands.branches({ root: '/r' })
  expect(query.mock.calls[0]?.[0]).toEqual({
    machineId: 'studio',
    kind: 'git.branches',
    request: { cwd: '/r' },
  })
  const { signal } = new AbortController()
  await commands.branches({ root: '/r', machineId: asMachineId('laptop'), signal })
  expect(query.mock.calls[1]).toEqual([
    expect.objectContaining({ machineId: 'laptop' }),
    { signal },
  ])
})

it('gives a refusal its sentence', async () => {
  const offline = setup({ ok: false, reason: 'machine-offline', message: 'x' })
  await expect(offline.commands.pulls({ root: '/r', state: 'open' })).rejects.toThrow(
    'Studio is offline. Start Podium on it and try again.',
  )
  const large = setup({ ok: false, reason: 'result-too-large', message: 'x' })
  await expect(large.commands.pullDiff({ root: '/r', number: 1 })).rejects.toThrow(
    'These changes are too large to show here. Read them on GitHub.',
  )
})
