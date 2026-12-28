/**
 * Adding and removing skills as machine commands: `manage` decides who may ask, the project's
 * folder comes from the stored repositories and stays on the server, and the record ends with the
 * command, however it ends. Over a real registry; the test plays the machine.
 */
import { asMutationId, firstAdminMemberId, mintDeviceId, type UserId } from '@podium/model'
import { afterEach, expect, it } from 'vitest'
import { userCommandPrincipal } from '../../command-principal'
import { SessionRegistry } from '../../live/relay'
import { SELF_HOSTED_WORKSPACE_ID } from '../../self-hosted-workspace'
import { memberFacts } from '../../store/fixtures/test-support'
import { grantMachineUse } from '../../test-support/host-daemon'
import { endCommandAsMachine } from '../../test-support/machine-command-end'
import { openTestStore } from '../../test-support/open-test-store'
import { commandRecordInput } from '../effects/published-input'
import { expireDueCommands, getMachineCommand, machineCommandKinds } from '../machine-commands'

const COLLEAGUE = 'usr_colleague' as UserId
const LOOKED_AT = { source: 'acme/tools', commit: 'a'.repeat(40), folders: ['skills/review'] }

const registries: SessionRegistry[] = []
afterEach(async () => {
  for (const reg of registries.splice(0)) await reg.dispose()
})

async function setup() {
  const store = await openTestStore(':memory:')
  const owner = await firstAdminMemberId(store)
  const machineId = store.hostMachine!.id
  await store.machines.upsertMachine({
    id: machineId,
    name: 'test-host',
    hostname: 'test-host',
    tokenHash: 'test',
    ownerUserId: owner,
    assignment: { server: true, agentExecution: true },
  })
  const reg = await SessionRegistry.create(store, undefined, { instanceId: 'default' })
  registries.push(reg)
  const submit = async (
    command: string,
    input: unknown,
    user: UserId = owner,
    role: 'admin' | 'member' = 'admin',
  ) =>
    await reg.services.syncWrite.submit(
      { mutationId: asMutationId(mintDeviceId('mut_')), command, version: 1, input },
      userCommandPrincipal(SELF_HOSTED_WORKSPACE_ID, user, role),
      'trpc',
    )
  const ask = async (
    kind: 'skill.add' | 'skill.remove',
    input: object,
    user?: UserId,
    role?: 'admin' | 'member',
  ) => {
    const id = mintDeviceId('eff_')
    const target = { kind: 'machine', id: machineId }
    const reply = await submit('effects.create', { id, kind, target, input }, user, role)
    return { id, commandId: `effect:${id}`, reply }
  }
  return { store, owner, machineId, submit, ask }
}

it('takes manage on the machine, checked again at hand-over', async () => {
  const r = await setup()
  await memberFacts(r.store).create({
    id: COLLEAGUE,
    displayName: 'Colleague',
    role: 'member',
    createdAt: '2026-01-01T00:00:00.000Z',
    disabledAt: null,
  })
  await grantMachineUse(r.store, r.machineId, COLLEAGUE, r.owner)
  for (const [kind, input] of [
    ['skill.add', LOOKED_AT],
    ['skill.remove', { name: 'review' }],
  ] as const) {
    const { id, reply } = await r.ask(kind, input, COLLEAGUE, 'member')
    expect(reply.outcome).toBe('rejected')
    expect(await r.store.effects.get(id)).toBeFalsy()
    expect(machineCommandKinds.get(kind)?.recheck).toBe('manage')
  }
})

it('finds the project’s folder itself, and tells no client where it is', async () => {
  const r = await setup()
  await r.store.repos.addRepo('/src/site', r.machineId, 'git@example.com:acme/site.git')
  const [repo] = await r.store.repos.listRepos(r.machineId)
  const { id, commandId, reply } = await r.ask('skill.add', { ...LOOKED_AT, repoId: repo?.repoId })
  expect(reply.outcome).toBe('applied')
  const command = await getMachineCommand(r.store, commandId)
  expect(command).toMatchObject({
    partition: `skills:${r.machineId}`,
    body: { ...LOOKED_AT, projectPath: '/src/site' },
  })
  const stored = await r.store.effects.get(id)
  expect(commandRecordInput('skill.add', stored?.input)).toEqual({
    ...LOOKED_AT,
    repoId: repo?.repoId,
  })
  const elsewhere = await r.ask('skill.add', { ...LOOKED_AT, repoId: 'repo-elsewhere' })
  expect(elsewhere.reply.outcome).not.toBe('applied')
})

it('ends the record as the command ends', async () => {
  const r = await setup()
  const end = async (outcome: Parameters<typeof endCommandAsMachine>[2]) => {
    const { id, commandId } = await r.ask('skill.add', LOOKED_AT)
    await endCommandAsMachine(r.store, commandId, outcome)
    return await r.store.effects.get(id)
  }
  expect(await end({ state: 'succeeded', result: { added: ['review'] } })).toMatchObject({
    status: 'succeeded',
    result: { added: ['review'] },
  })
  expect(await end({ state: 'succeeded', result: { added: [], kept: ['review'] } })).toMatchObject({
    status: 'failed',
    error: { code: 'exists' },
    result: { kept: ['review'] },
  })
  expect(
    await end({ state: 'failed', reason: 'download', result: { error: 'no route' } }),
  ).toMatchObject({ status: 'failed', error: { code: 'download' }, result: { error: 'no route' } })
  expect((await end({ state: 'unknown', reason: 'interrupted-by-restart' }))?.status).toBe(
    'unknown',
  )
})

it('is not done long after it was asked for, and can be cancelled while it waits', async () => {
  const r = await setup()
  const waiting = await r.ask('skill.remove', { name: 'review' })
  expect((await r.submit('effects.cancel', { id: waiting.id })).outcome).toBe('applied')
  expect((await r.store.effects.get(waiting.id))?.status).toBe('cancelled')
  const late = await r.ask('skill.add', LOOKED_AT)
  await r.store.transact(
    async () => await expireDueCommands(r.store, 100, { now: () => Date.now() + 11 * 60_000 }),
  )
  expect((await r.store.effects.get(late.id))?.status).toBe('expired')
})
