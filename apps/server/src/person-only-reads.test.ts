/**
 * `memory.corrections` AND `projectCommands.get` ANSWER A PERSON ABOUT THEMSELVES ALONE.
 *
 * What a person corrected agents on is their private text, and their approvals and commands for
 * a project decide what runs on their machines. Each is read with the person's own login: another
 * member gets their own (here none), and an agent's session is refused, the one that works for
 * that very person too.
 */

import { asRepoId } from '@podium/model'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { appRouter } from './router'
import { SELF_HOSTED_WORKSPACE_ID } from './self-hosted-workspace'
import { permissiveFixturePrincipal } from './test-support/capabilities'
import { requestPartsOf } from './test-support/request-parts'
import { seedRows } from './test-support/seed-rows'
import {
  MEMBERS,
  startTwoMemberInstance,
  type TwoMemberInstance,
} from './test-support/two-member-instance'

const REPO = asRepoId('repo-private')
const AT = '2026-12-28T00:00:00.000Z'
const TEXT = 'Never mention the merger.'

let f: TwoMemberInstance

beforeAll(async () => {
  f = await startTwoMemberInstance()
  const store = f.handle.registry.sessionStore
  const alice = MEMBERS.alice.id
  await seedRows(store, async () => {
    await store.ruleCorrections.add({
      id: 'c-alice',
      ownerUserId: alice,
      repoId: REPO,
      text: TEXT,
      normalized: TEXT.toLowerCase(),
      createdAt: AT,
    })
    await store.ruleCorrections.addSession('c-alice', { sessionId: f.sessions.alice, at: AT })
    await store.projectCommands.approve(alice, REPO, 'a'.repeat(64), AT)
    await store.projectCommands.setOverrides(alice, REPO, { setup: 'echo private' }, AT)
  })
}, 60_000)
afterAll(async () => {
  await f?.close()
})

/** The session of `member`, calling with the capability an agent of theirs holds. */
function agentOf(member: 'alice' | 'bob') {
  const { registry } = f.handle
  const onBehalfOf = MEMBERS[member].id
  const capability = {
    workspaceId: SELF_HOSTED_WORKSPACE_ID,
    role: 'worker' as const,
    scope: { kind: 'owned' as const, userId: onBehalfOf },
    actorSessionId: f.sessions[member],
    onBehalfOf,
  }
  return appRouter.createCaller({
    ...requestPartsOf(registry),
    repos: registry.services.repos,
    capability,
    principal: permissiveFixturePrincipal(SELF_HOSTED_WORKSPACE_ID, capability, {
      parentSessionOf: () => undefined,
      onBehalfOfFor: () => onBehalfOf,
    }),
  })
}

describe('memory.corrections', () => {
  it('answers each member with their own', async () => {
    const mine = await (await f.as('alice')).trpc.memory.corrections.query()
    expect(mine.corrections.map((c) => c.text)).toEqual([TEXT])
    expect(await (await f.as('bob')).trpc.memory.corrections.query()).toEqual({ corrections: [] })
  })

  it.each(['alice', 'bob'] as const)("refuses %s's agent", async (member) => {
    await expect(agentOf(member).memory.corrections()).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'Only a person reads their own memory.',
    })
  })
})

describe('projectCommands.get', () => {
  it('answers each member with their own', async () => {
    const input = { repoId: REPO }
    expect(await (await f.as('alice')).trpc.projectCommands.get.query(input)).toEqual({
      overrides: { setup: 'echo private' },
      approvals: 1,
    })
    expect(await (await f.as('bob')).trpc.projectCommands.get.query(input)).toEqual({
      overrides: null,
      approvals: 0,
    })
  })

  it.each(['alice', 'bob'] as const)("refuses %s's agent", async (member) => {
    await expect(agentOf(member).projectCommands.get({ repoId: REPO })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'Only a person reads their own project commands.',
    })
  })
})
