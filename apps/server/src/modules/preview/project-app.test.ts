/** WHO MAY START A PROJECT'S APP, AND WHAT AN APPROVAL WRITES (POD-16). */
import { asMachineId, asRepoId, asUserId } from '@podium/model'
import type { PreviewRunAnswer, PreviewRunRequest, ProjectCommandsReview } from '@podium/protocol'
import { beforeEach, expect, it } from 'vitest'
import { MachineQueryRefused } from '../machine-queries/refusal'
import { type ProjectAppDeps, runProjectApp } from './project-app'

const HASH = 'a'.repeat(64)
const input = { machineId: asMachineId('m'), root: '/work', action: 'start' } as const
const review = {
  hash: HASH,
  commands: { copy: [], setupTimeoutSeconds: 1, teardownTimeoutSeconds: 1 },
  scripts: [],
} as ProjectCommandsReview
let approved: string[]
let sent: PreviewRunRequest[]
let deps: ProjectAppDeps

beforeEach(() => {
  approved = []
  sent = []
  deps = {
    person: asUserId('alice'),
    approvals: {
      grant: async () => ({ approved: [...approved] }),
      approve: async (_person, _repo, hash) => void approved.push(hash),
    },
    mayUse: async () => true,
    checkout: async () => ({ repoId: asRepoId('r'), mainCheckout: '/main' }),
    act: async (_machine, request) => {
      sent.push(request)
      const answer: PreviewRunAnswer = request.grant.approved.includes(HASH)
        ? { state: 'ready' }
        : { state: 'needs-approval', review }
      return { status: 'answered', answer }
    },
  }
})

it('starts for a person who approved exactly this', async () => {
  expect(await runProjectApp(input, deps)).toMatchObject({ state: 'needs-approval' })
  expect(approved).toEqual([])
  expect(await runProjectApp({ ...input, approve: HASH }, deps)).toEqual({ state: 'ready' })
  expect(approved).toEqual([HASH])
  expect(sent.map(({ action, mainCheckout }) => [action, mainCheckout])).toEqual([
    ['start', '/main'],
    ['read', '/main'],
    ['start', '/main'],
  ])
})

it('writes no approval for content the checkout no longer has', async () => {
  const answer = await runProjectApp({ ...input, approve: 'b'.repeat(64) }, deps)
  expect(answer).toMatchObject({ state: 'needs-approval' })
  expect(approved).toEqual([])
  expect(sent.map(({ action }) => action)).toEqual(['read'])
})

it('asks no machine for an agent, a stranger or a checkout that is gone', async () => {
  for (const without of [
    { person: undefined },
    { mayUse: async () => false },
    { checkout: async () => undefined },
  ])
    expect(await runProjectApp({ ...input, approve: HASH }, { ...deps, ...without })).toMatchObject(
      { state: 'refused' },
    )
  // Support and agents see no button.
  expect(await runProjectApp({ ...input, action: 'read' }, { ...deps, person: undefined })).toEqual(
    {
      state: 'none',
    },
  )
  expect(sent).toEqual([])
  expect(approved).toEqual([])
})

it('says when the machine is too old', async () => {
  const act = async () => {
    throw new MachineQueryRefused('machine-too-old')
  }
  expect(await runProjectApp(input, { ...deps, act })).toEqual({
    state: 'refused',
    message: 'Update Podium on this machine to run the project’s app from here.',
  })
})
