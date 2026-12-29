import { BROWSER_TOO_OLD } from '@podium/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { cookieCredentials, createAuthClient, decideAccount, parseAuthStatus } from './index'

const capabilities = {
  version: 1,
  passwordSignIn: true,
  providers: ['google', 'github'],
  selfSignUp: true,
  invitationDelivery: 'mail',
  passwordReset: 'mail',
  emailVerification: true,
  organisations: true,
  sameMachineSignIn: false,
  adminSignOutEverywhere: false,
  adminEndDeviceSignIn: false,
  accountUrl: 'https://accounts.example/account',
}
afterEach(() => vi.unstubAllGlobals())
test('keeps the server capability list and prompt without projecting an edition', () => {
  const status = parseAuthStatus({
    needsAuth: true,
    authed: false,
    userId: null,
    capabilities,
    prompt: 'email-password',
  })
  expect(status).toMatchObject({ capabilities, prompt: 'email-password' })
  expect(status).not.toHaveProperty('mode')
})
test('refuses an invalid capability list instead of guessing sign-in controls', () => {
  expect(() =>
    parseAuthStatus({
      needsAuth: true,
      authed: false,
      capabilities: { ...capabilities, providers: ['unknown'] },
    }),
  ).toThrow()
})
test('accepts shared accounts with no password recovery channel', () => {
  const status = parseAuthStatus({
    needsAuth: true,
    authed: false,
    capabilities: { ...capabilities, passwordReset: 'none', emailVerification: false },
    prompt: 'email-password',
  })
  expect(status.capabilities?.passwordReset).toBe('none')
  expect(decideAccount(status).kind).toBe('login')
})
test('recognises membership denial from the shared identity envelope', () => {
  const status = parseAuthStatus({
    needsAuth: true,
    authed: false,
    userId: null,
    capabilities,
    prompt: 'email-password',
    denied: 'not_workspace_member',
  })
  expect(decideAccount(status)).toMatchObject({
    kind: 'membership-denied',
    reason: 'This account is not a member of this workspace.',
  })
})
test('signs out through the same endpoint without probing an edition', async () => {
  const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response('{}'))
  const client = createAuthClient({ credentials: cookieCredentials, fetch })
  await client.logout('https://workspace.example')
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://workspace.example/auth/logout'])
})

test('invalid capabilities cannot fall through to browser offline recovery', async () => {
  const client = createAuthClient({
    credentials: cookieCredentials,
    validateProbeEnvelope: false,
    fetch: async () =>
      Response.json({
        needsAuth: true,
        authed: false,
        capabilities: { ...capabilities, providers: ['unknown'] },
      }),
  })
  expect(await client.probeAuth('https://workspace.example')).toMatchObject({
    kind: 'ready',
    auth: { kind: 'failure', failure: { kind: 'auth-intercepted' } },
  })
})

test('validates optional sign-in controls before a deferred gate uses them', async () => {
  const client = createAuthClient({
    credentials: cookieCredentials,
    fetch: async () => Response.json({ capabilities, prompt: 'unknown' }),
  })
  expect(await client.fetchSignInOptions('https://workspace.example')).toEqual({ capabilities })
})

test('a browser the server finds too old reads why it cannot sign in', async () => {
  const client = createAuthClient({
    credentials: cookieCredentials,
    fetch: async () => Response.json(BROWSER_TOO_OLD, { status: 403 }),
  })
  expect(await client.login('https://podium.example', 'password')).toEqual({
    ok: false,
    error: BROWSER_TOO_OLD.message,
  })
})
