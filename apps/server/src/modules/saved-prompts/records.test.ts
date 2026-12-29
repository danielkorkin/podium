/**
 * SAVED PROMPTS (POD-15) through the registry the server composes: a personal prompt is its
 * owner's alone, a project prompt every member's, an agent session writes neither.
 */
import {
  asRepoId,
  asUserId,
  firstAdminMemberId,
  MAX_SAVED_PROMPTS,
  type RepoId,
  savedPromptId,
  type UserId,
} from '@podium/model'
import { afterEach, describe, expect, it } from 'vitest'
import { type CommandPrincipal, userCommandPrincipal } from '../../command-principal'
import { SELF_HOSTED_WORKSPACE_ID } from '../../self-hosted-workspace'
import { permissiveFixturePrincipalAsync } from '../../test-support/capabilities'
import { seedRows } from '../../test-support/seed-rows'
import { disposeOracles, makeOracle, type Oracle } from '../sessions/oracle-support'
import { envelope, rowsOf } from '../sync-write/outbox-test-support'

afterEach(() => disposeOracles())

const admin = firstAdminMemberId()
const other = asUserId('usr_member_15')
const as = (user: UserId) => userCommandPrincipal(SELF_HOSTED_WORKSPACE_ID, user, 'member')

let calls = 0
async function write(
  o: Oracle,
  principal: CommandPrincipal,
  op: 'create' | 'edit' | 'remove',
  input: unknown,
) {
  const mutationId = `mut_prompt_${++calls}`
  const reply = await o.reg.services.syncWrite.submit(
    envelope(`records.savedPrompt.${op}`, input, mutationId),
    principal,
    'trpc',
  )
  const rows = (await rowsOf(o, mutationId)).map((row) => [row.entity, row.entityId, row.op])
  return { outcome: reply.outcome, reply, rows }
}

const fields = { name: ' Review ', text: 'Review {{file}}\n' }

async function project(o: Oracle): Promise<RepoId> {
  await o.store.repos.addRepo(
    '/srv/prompts',
    o.store.hostMachine!.id,
    'https://example.com/team/prompts.git',
  )
  const repo = (await o.store.repos.listRepos()).find((row) => row.path === '/srv/prompts')
  if (!repo?.repoId) throw new Error('the project has no id')
  return repo.repoId
}

describe('saved prompt records', () => {
  it('keeps a personal prompt to its owner', async () => {
    const o = await makeOracle()
    const id = savedPromptId(other)
    const made = await write(o, as(other), 'create', { id, fields })
    expect(made.rows).toEqual([['savedPrompt', id, 'upsert']])
    // The name is trimmed, the text kept as typed.
    expect(await o.store.savedPrompts.get(id)).toMatchObject({
      repoId: null,
      name: 'Review',
      text: 'Review {{file}}\n',
    })

    const text = 'mine now'
    const edit = { id, patch: { text }, expectedRevision: 1 }
    expect((await write(o, as(admin), 'edit', edit)).outcome).toBe('rejected')
    expect((await write(o, as(admin), 'remove', { id, expectedRevision: 1 })).outcome).toBe(
      'rejected',
    )
    const forThem = { id: savedPromptId(other), fields }
    expect((await write(o, as(admin), 'create', forThem)).outcome).toBe('rejected')

    expect((await write(o, as(other), 'edit', edit)).rows).toEqual([['savedPrompt', id, 'upsert']])
    expect(await o.store.savedPrompts.get(id)).toMatchObject({ name: 'Review', text })
    expect((await write(o, as(other), 'remove', { id, expectedRevision: 2 })).rows).toEqual([
      ['savedPrompt', id, 'remove'],
    ])
    expect(await o.store.savedPrompts.get(id)).toBeUndefined()
  })

  it('lets every member change a project prompt, and says who did', async () => {
    const o = await makeOracle()
    const repoId = await project(o)
    const id = savedPromptId(null)
    const made = await write(o, as(admin), 'create', { id, fields: { ...fields, repoId } })
    expect(made.rows).toEqual([['savedPrompt', id, 'upsert']])
    const edit = { id, patch: { name: 'Theirs' }, expectedRevision: 1 }
    expect((await write(o, as(other), 'edit', edit)).outcome).toBe('applied')
    expect(await o.store.savedPrompts.get(id)).toMatchObject({
      repoId,
      name: 'Theirs',
      revision: 2,
      createdBy: admin,
      updatedBy: other,
    })

    // The second of two people editing is refused, and so is a delete of what they had not seen.
    const late = await write(o, as(admin), 'edit', { ...edit, patch: { name: 'Mine' } })
    expect(late.reply).toMatchObject({ outcome: 'rejected', refusal: { kind: 'conflict' } })
    const gone = await write(o, as(admin), 'remove', { id, expectedRevision: 1 })
    expect(gone.reply).toMatchObject({ outcome: 'rejected', refusal: { kind: 'conflict' } })
    expect(await o.store.savedPrompts.get(id)).toMatchObject({ name: 'Theirs', revision: 2 })
    expect((await write(o, as(other), 'remove', { id, expectedRevision: 2 })).outcome).toBe(
      'applied',
    )
  })

  it('writes a save sent twice once, and lets its owner change what it wrote', async () => {
    const o = await makeOracle()
    const id = savedPromptId(other)
    const send = async (op: 'create' | 'edit', input: object, mutationId: string) =>
      await o.reg.services.syncWrite.submit(
        envelope(`records.savedPrompt.${op}`, input, mutationId),
        as(other),
        'trpc',
      )
    const first = { id, fields }
    expect(await send('create', first, 'mut_lost')).toMatchObject({ replayed: false })
    expect(await send('create', first, 'mut_lost')).toMatchObject({
      outcome: 'applied',
      replayed: true,
    })
    expect(await o.store.savedPrompts.countIn({ owner: other, repoId: null })).toBe(1)

    const changed = { id, fields: { ...fields, text: 'changed' } }
    expect(await send('create', changed, 'mut_changed')).toMatchObject({
      outcome: 'rejected',
      refusal: { kind: 'conflict' },
    })
    const edit = { id, patch: { text: 'changed' }, expectedRevision: 1 }
    expect(await send('edit', edit, 'mut_edit')).toMatchObject({ outcome: 'applied' })
    expect(await o.store.savedPrompts.get(id)).toMatchObject({ text: 'changed', revision: 2 })
  })

  it('refuses a prompt whose id and project disagree, or whose project is unknown', async () => {
    const o = await makeOracle()
    const repoId = await project(o)
    const attempts = [
      { id: savedPromptId(admin), fields: { ...fields, repoId } },
      { id: savedPromptId(null), fields },
      { id: savedPromptId(null), fields: { ...fields, repoId: asRepoId('gone') } },
      { id: savedPromptId(admin), fields: { name: 'Blank', text: ' \n' } },
    ]
    for (const input of attempts) {
      expect((await write(o, as(admin), 'create', input)).outcome).toBe('rejected')
    }
  })

  it('refuses an agent session in both its shapes, and support staff, every write', async () => {
    const o = await makeOracle()
    const { sessionId } = await o.call.sessions.create({ agentKind: 'shell', cwd: '/a' })
    const agent = await permissiveFixturePrincipalAsync(
      SELF_HOSTED_WORKSPACE_ID,
      await o.reg.live.sessions.capabilityForSession(sessionId),
      { parentSessionOf: async () => undefined, onBehalfOfFor: async () => admin },
    )
    const person = as(admin)
    const callers: Record<string, CommandPrincipal> = {
      agent,
      'session as its person': {
        ...person,
        capability: { ...person.capability, actorSessionId: sessionId },
      },
      support: userCommandPrincipal(SELF_HOSTED_WORKSPACE_ID, admin, 'support'),
    }
    expect(agent.kind).toBe('agent')
    const repoId = await project(o)
    const places = [
      { newId: () => savedPromptId(admin), where: {} },
      { newId: () => savedPromptId(null), where: { repoId } },
    ]
    for (const { newId, where } of places) {
      const id = newId()
      const made = await write(o, person, 'create', { id, fields: { ...fields, ...where } })
      expect(made.outcome).toBe('applied')
      const before = await o.store.savedPrompts.get(id)
      for (const [name, caller] of Object.entries(callers)) {
        const planted = newId()
        const attempts = [
          await write(o, caller, 'create', { id: planted, fields: { ...fields, ...where } }),
          await write(o, caller, 'edit', { id, patch: { text: 'planted' }, expectedRevision: 1 }),
          await write(o, caller, 'remove', { id, expectedRevision: 1 }),
        ]
        for (const { reply, rows } of attempts) {
          expect(reply, name).toMatchObject({
            outcome: 'rejected',
            refusal: { kind: 'unauthorized' },
          })
          expect(rows, name).toEqual([])
        }
        expect(await o.store.savedPrompts.get(planted), name).toBeUndefined()
        expect(await o.store.savedPrompts.get(id), name).toEqual(before)
      }
    }
  })

  it('stops at the limit for one person, and counts nobody else’s', async () => {
    const o = await makeOracle()
    await seedRows(o.store, async () => {
      for (let n = 0; n < MAX_SAVED_PROMPTS; n++) {
        await o.store.savedPrompts.insert({
          id: savedPromptId(admin),
          owner: admin,
          repoId: null,
          name: `p${n}`,
          text: 'x',
          actor: admin,
          now: '2026-12-28T00:00:00.000Z',
        })
      }
    })
    const full = await write(o, as(admin), 'create', { id: savedPromptId(admin), fields })
    expect(full.outcome).toBe('rejected')
    const theirs = await write(o, as(other), 'create', { id: savedPromptId(other), fields })
    expect(theirs.outcome).toBe('applied')
  })
})
