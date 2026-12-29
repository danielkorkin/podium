/** Who may set the key: an administrator in person, never an agent that acts for one. */
import { asIssueId, asSessionId, type Capability, firstAdminMemberId } from '@podium/model'
import { afterEach, expect, it } from 'vitest'
import { SessionRegistry } from '../../live/relay'
import { appRouter } from '../../router'
import { SELF_HOSTED_WORKSPACE_ID } from '../../self-hosted-workspace'
import { permissiveFixturePrincipal } from '../../test-support/capabilities'
import { testApnsKey } from '../../test-support/fake-apns'
import { requestPartsOf } from '../../test-support/request-parts'

const AGENT_FOR_ADMIN: Capability = {
  workspaceId: SELF_HOSTED_WORKSPACE_ID,
  role: 'worker',
  scope: { kind: 'subtree', rootId: asIssueId('iss_apple_push') },
  actorSessionId: asSessionId('ses_apple_push'),
  onBehalfOf: firstAdminMemberId(),
}

let registry: SessionRegistry | undefined
afterEach(async () => await registry?.sessionStore.close())

it('refuses an agent acting for an admin, and stores nothing', async () => {
  registry = await SessionRegistry.create(undefined, undefined, { instanceId: 'default' })
  const store = registry.sessionStore
  const caller = appRouter.createCaller({
    ...requestPartsOf(registry),
    repos: registry.services.repos,
    users: store.users,
    loginRequired: async () => true,
    capability: AGENT_FOR_ADMIN,
    principal: permissiveFixturePrincipal(SELF_HOSTED_WORKSPACE_ID, AGENT_FOR_ADMIN, {
      parentSessionOf: () => undefined,
    }),
  })
  const calls = [
    caller.applePush.configure({
      key: testApnsKey().key,
      keyId: 'ABCDE12345',
      teamId: 'TEAM123456',
      bundleId: 'com.example.podium',
    }),
    caller.applePush.clear({}),
    caller.applePush.sendTest({}),
    caller.applePush.settings(),
  ]
  for (const answer of await Promise.allSettled(calls))
    expect(answer).toMatchObject({ status: 'rejected', reason: { code: 'FORBIDDEN' } })
  expect(await store.secrets.hasApplePushKey()).toBe(false)
  expect(await store.settings.applePushConfig()).toBeUndefined()
})
