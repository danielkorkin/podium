/**
 * The `harness-one-shot` route: a direct call on a Claude login is one tool-less turn of Claude
 * Code on the machine that holds the login, asked once as `harness.one-shot`.
 */
import { asMachineId, asUserId, Inventory } from '@podium/model'
import type { HarnessOneShotAnswer, HarnessOneShotRequest } from '@podium/protocol'
import { afterEach, expect, it } from 'vitest'
import { LlmConfigError } from '../../llm'
import type { SessionStore } from '../../store'
import { memberFacts } from '../../store/fixtures/test-support'
import { openTestStore } from '../../test-support/open-test-store'
import { complete, InferenceNotConfigured, type OnMachineTransport } from './complete'

const OWNER = asUserId('user:claude-owner')
const DESK = asMachineId('desk')
const NOW = '2026-12-27T00:00:00.000Z'

let store: SessionStore | undefined
afterEach(async () => {
  await store?.close()
  store = undefined
})

async function world(answer: HarnessOneShotAnswer, state: 'in' | 'out' = 'in') {
  const s = await openTestStore(':memory:')
  store = s
  await memberFacts(s).create(
    { id: OWNER, displayName: 'Owner', role: 'member', createdAt: NOW, disabledAt: null },
    'not-a-real-hash',
  )
  await s.machines.upsertMachine({
    id: DESK,
    name: 'desk',
    hostname: 'desk',
    tokenHash: 'test',
    ownerUserId: OWNER,
    assignment: { server: false, agentExecution: true },
  })
  const login = await s.credentials.insert({
    ownerUserId: OWNER,
    label: 'Claude login',
    type: 'anthropic.claude-login',
    identity: { fingerprint: 'fp-claude' },
  })
  const asked: HarnessOneShotRequest[] = []
  const failures: string[] = []
  const inventory = Inventory.parse({
    os: 'darwin',
    arch: 'arm64',
    agents: [
      {
        kind: 'claude-code',
        installed: true,
        login: { state, identity: { fingerprint: 'fp-claude' } },
      },
    ],
  })
  const onMachine: OnMachineTransport = {
    listMachines: async () => [{ id: DESK, name: 'desk', inventory }],
    isOnline: async () => true,
    defaultMachineId: async () => DESK,
    codexComplete: async () => {
      throw new Error('a Claude login never takes the Codex route')
    },
    oneShot: async (_machine, input) => {
      asked.push(input)
      return answer
    },
  }
  const deps = {
    store: s,
    onMachine,
    onCredentialFailure: async (f: { failure: string }) => {
      failures.push(f.failure)
    },
  }
  return { s, login, asked, failures, deps }
}

const messages = [
  { role: 'system' as const, content: 'Be brief.' },
  { role: 'user' as const, content: 'Name this.' },
]

it('the background role on a Claude login answers from its machine', async () => {
  const { s, login, asked, deps } = await world({ ok: true, text: 'A title' })
  await s.settings.applyPreferencePatch(
    OWNER,
    { 'roles.background.credentialId': login.id, 'roles.background.model': 'haiku' },
    NOW,
  )
  const result = await complete(deps, { role: 'background', messages, actingUserId: OWNER })
  expect(result).toMatchObject({ text: 'A title', servedBy: login.id })
  expect(asked).toEqual([
    {
      harness: 'claude-code',
      model: 'haiku',
      system: 'Be brief.',
      prompt: 'Name this.',
      effort: 'low',
    },
  ])
})

// What the daemon answers (`parseClaudeOneShot`): Claude Code's own sentence, after the HTTP status
// when the program gave one.
it.each([
  "claude 429: You've hit your session limit · resets 5am (America/New_York)",
  "Claude Code: You've hit your weekly limit · resets Mon 12:00am (America/New_York)",
])('a used-up plan is the call’s error, asked once, and recorded as a limit: %s', async (error) => {
  const { login, asked, failures, deps } = await world({ ok: false, error })
  await expect(
    complete(deps, { credentialId: login.id, messages, actingUserId: OWNER }),
  ).rejects.toThrow(error)
  expect(asked).toHaveLength(1)
  expect(failures).toEqual(['limit'])
})

it.each([
  'claude 429: Server is temporarily limiting requests (not your usage limit)',
  'claude 529: Overloaded',
  'Claude Code did not answer in time.',
])('a failure that clears by itself says nothing about the login (POD-20): %s', async (error) => {
  const { login, asked, failures, deps } = await world({ ok: false, error })
  await expect(
    complete(deps, { credentialId: login.id, messages, actingUserId: OWNER }),
  ).rejects.toThrow(error)
  expect(asked).toHaveLength(1)
  expect(failures).toEqual([])
})

it('a signed-out login and a call with tools are not asked', async () => {
  const out = await world({ ok: true, text: 'x' }, 'out')
  await expect(
    complete(out.deps, { credentialId: out.login.id, messages, actingUserId: OWNER }),
  ).rejects.toBeInstanceOf(LlmConfigError)
  await expect(
    complete(out.deps, {
      credentialId: out.login.id,
      messages,
      tools: [{ name: 't', description: 't', parameters: {} }],
      actingUserId: OWNER,
    }),
  ).rejects.toBeInstanceOf(InferenceNotConfigured)
  expect(out.asked).toEqual([])
})
