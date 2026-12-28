/**
 * AGENT RULES THROUGH THE COMPOSED SERVER (POD-12): a session spawned onto a task that names no
 * agent follows its owner's rules, and its row keeps the rule. A shell and a named agent do not.
 */
import { AgentRules, firstAdminMemberId, type IssueId } from '@podium/model'
import { sql } from 'drizzle-orm'
import { afterEach, expect, it } from 'vitest'
import { seedRows } from '../../test-support/seed-rows'
import { storeSql } from '../../test-support/store-sql'
import { sealCredentialSecret } from '../credentials/vault'
import { disposeOracles, makeOracle, type Oracle } from './oracle-support'

afterEach(() => disposeOracles())

async function withRules(
  rules: (profileId: string) => object,
  opts?: Parameters<typeof makeOracle>[0],
) {
  const o = await makeOracle(opts)
  await seedRows(o.store, async () => {
    await o.store.repos.addRepo('/p', o.machineId)
  })
  const review = (await o.store.agentProfiles.list()).find(({ name }) => name === 'review')
  if (!review) throw new Error('no review profile')
  const userId = firstAdminMemberId()
  await seedRows(o.store, async () => {
    await o.store.settings.setSettingsFor(
      userId,
      {
        ...(await o.store.settings.getSettingsFor(userId)),
        agentRules: AgentRules.parse(rules(review.id)),
      },
      new Date().toISOString(),
    )
  })
  const issue = await o.call.issues.create({
    repoPath: '/p',
    title: 'Fix the docs',
    startNow: false,
  })
  return { o, review, issueId: issue.id as IssueId }
}

const spawn = async (o: Oracle, issueId: IssueId, agentKind?: 'claude-code' | 'shell') => {
  const { sessionId } = await o.call.sessions.create({
    cwd: '/p',
    issueId,
    ...(agentKind ? { agentKind } : {}),
  })
  return await o.store.sessions.getSession(sessionId)
}

it('a spawn that names no agent follows the owner’s fixed rule', async () => {
  const { o, review, issueId } = await withRules((profileId) => ({
    fixed: [{ id: 'f', profileId, titleWords: ['docs'] }],
  }))
  expect(await spawn(o, issueId)).toMatchObject({
    agentProfileId: review.id,
    agentRoute: { by: 'rule', rule: 'title has “docs”', profile: 'review' },
  })
  for (const kind of ['claude-code', 'shell'] as const) {
    const named = await spawn(o, issueId, kind)
    expect(named).toMatchObject({ agentKind: kind, agentProfileId: null })
    expect(named).not.toHaveProperty('agentRoute')
  }
})

it('written rules without a background model leave the default, and say so', async () => {
  const { o, issueId } = await withRules((profileId) => ({
    described: [{ id: 'd', profileId, text: 'docs work' }],
  }))
  expect(await spawn(o, issueId)).toMatchObject({
    agentProfileId: null,
    agentRoute: { by: 'default', reason: 'not-configured' },
  })
})

it('a saved choice that cannot be read is left out, and the session stays readable', async () => {
  const { o, issueId } = await withRules((profileId) => ({
    fixed: [{ id: 'f', profileId, titleWords: ['docs'] }],
  }))
  const row = await spawn(o, issueId)
  if (!row) throw new Error('no session')
  await seedRows(o.store, async () => {
    await storeSql(o.store).run(
      sql`UPDATE sessions SET agent_route = '{"by":"someone"}' WHERE id = ${row.id}`,
    )
  })
  const read = await o.store.sessions.getSession(row.id)
  expect(read?.id).toBe(row.id)
  expect(read).not.toHaveProperty('agentRoute')
})

it('a trial answers as a start would, on the caller’s own rules and model, and starts nothing', async () => {
  const asked: string[] = []
  const { o } = await withRules(
    (profileId) => ({
      fixed: [{ id: 'f', profileId, labels: ['docs'] }],
      described: [{ id: 'd', profileId, text: 'copy work' }],
    }),
    {
      credentialProviderFetch: async (_url, init) => {
        asked.push(String(init?.body))
        const content = [{ type: 'text', text: '{"rule":"d","sure":true}' }]
        return new Response(JSON.stringify({ content }), { status: 200 })
      },
    },
  )
  const before = {
    sessions: (await o.call.sessions.list()).length,
    issues: (await o.call.issues.list({})).length,
  }
  expect(await o.call.agentProfiles.tryRules({ title: 'Guide', labels: ['Docs'] })).toEqual({
    by: 'rule',
    rule: 'label docs',
    profile: 'review',
  })
  expect(await o.call.agentProfiles.tryRules({ title: 'Reword it', text: 'A button' })).toEqual({
    by: 'default',
    reason: 'not-configured',
  })

  const userId = firstAdminMemberId()
  const key = await o.store.credentials.insert({
    ownerUserId: userId,
    label: 'Background key',
    type: 'anthropic.api-key',
  })
  await sealCredentialSecret(o.store, key, 'sk-FAKE-trial-0000', 0)
  const settings = await o.store.settings.getSettingsFor(userId)
  await seedRows(o.store, async () => {
    await o.store.settings.setSettingsFor(
      userId,
      {
        ...settings,
        roles: {
          ...settings.roles,
          background: {
            ...settings.roles.background,
            credentialId: key.id,
            model: 'claude-haiku-5-5',
          },
        },
      },
      new Date().toISOString(),
    )
  })
  expect(await o.call.agentProfiles.tryRules({ title: 'Reword it', text: 'A button' })).toEqual({
    by: 'model',
    rule: 'copy work',
    profile: 'review',
  })
  expect(asked).toHaveLength(1)
  expect(asked[0]).toContain('A button')
  expect({
    sessions: (await o.call.sessions.list()).length,
    issues: (await o.call.issues.list({})).length,
  }).toEqual(before)
})
