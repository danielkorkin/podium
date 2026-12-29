/** The connection to Apple against a fake APNs: signature, headers, and what each answer means. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  type FakeApns,
  readProviderToken,
  startFakeApns,
  testApnsKey,
} from '../../test-support/fake-apns'
import { APNS_ORIGINS, ApnsClient, type ApnsPush, isApnsKey } from './apns-client'
import { PROVIDER_TOKEN_MS } from './timing'

const { key, publicKey } = testApnsKey()
const credentials = { key, keyId: 'ABCDE12345', teamId: 'TEAM123456' }
const NOW = Date.parse('2026-12-01T10:00:00.000Z')
const push = (patch: Partial<ApnsPush> = {}): ApnsPush => ({
  environment: 'sandbox',
  token: 'ab'.repeat(32),
  topic: 'com.example.podium',
  pushType: 'alert',
  priority: 10,
  expiresAt: NOW + 60_000,
  collapseId: 'event-1',
  payload: { aps: { alert: 'Hello' } },
  ...patch,
})

let apns: FakeApns
beforeEach(async () => {
  apns = await startFakeApns()
})
afterEach(async () => await apns.close())

describe('the APNs client', () => {
  it("sends to Apple's two hosts and no other", () => {
    expect(APNS_ORIGINS).toEqual({
      sandbox: 'https://api.sandbox.push.apple.com',
      production: 'https://api.push.apple.com',
    })
  })

  it('signs with ES256 and sends the headers Apple asks for', async () => {
    const client = apns.client({ now: () => NOW })
    expect(await client.send(push(), credentials)).toEqual({ ok: true })
    const [sent] = apns.pushes
    expect(sent?.token).toBe('ab'.repeat(32))
    expect(sent?.payload).toEqual({ aps: { alert: 'Hello' } })
    expect(sent?.headers).toMatchObject({
      ':method': 'POST',
      'apns-topic': 'com.example.podium',
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(NOW / 1_000 + 60),
      'apns-collapse-id': 'event-1',
    })
    expect(readProviderToken(sent?.headers.authorization, publicKey)).toEqual({
      header: { alg: 'ES256', kid: 'ABCDE12345' },
      claims: { iss: 'TEAM123456', iat: NOW / 1_000 },
      valid: true,
    })
  })

  it('keeps one connection and one signed token, and signs again when it is old', async () => {
    let now = NOW
    const client = apns.client({ now: () => now })
    await client.send(push(), credentials)
    now += PROVIDER_TOKEN_MS - 1
    await client.send(push(), credentials)
    now += 1
    await client.send(push(), credentials)
    const [first, second, third] = apns.pushes.map((sent) => sent.headers.authorization)
    expect(second).toBe(first)
    expect(third).not.toBe(first)
    expect(apns.connections()).toBe(1)
  })

  it('opens a new connection for a new key', async () => {
    const client = apns.client()
    await client.send(push(), credentials)
    const other = testApnsKey()
    await client.send(push(), { ...credentials, key: other.key })
    expect(apns.connections()).toBe(2)
    const last = apns.pushes.at(-1)?.headers.authorization
    expect(readProviderToken(last, other.publicKey).valid).toBe(true)
  })

  it.each([
    [400, 'BadDeviceToken', 'dead'],
    [410, 'ExpiredToken', 'dead'],
    [400, 'DeviceTokenNotForTopic', 'refused'],
    [403, 'InvalidProviderToken', 'refused'],
    [403, 'BadEnvironmentKeyIdInToken', 'refused'],
    [429, 'TooManyRequests', 'later'],
    [500, 'InternalServerError', 'later'],
    [503, 'ServiceUnavailable', 'later'],
  ])('reads %i %s as %s', async (status, reason, kind) => {
    apns.answer(() => ({ status, body: { reason } }))
    expect(await apns.client().send(push(), credentials)).toEqual({
      ok: false,
      status,
      reason,
      kind,
    })
    expect(apns.pushes).toHaveLength(1)
  })

  it('keeps the time Apple gives with a 410', async () => {
    apns.answer(() => ({ status: 410, body: { reason: 'Unregistered', timestamp: NOW } }))
    expect(await apns.client().send(push(), credentials)).toMatchObject({
      kind: 'dead',
      deadAt: NOW,
    })
  })

  it('signs again once when Apple calls the token expired', async () => {
    let first = true
    apns.answer(() => {
      if (!first) return { status: 200 }
      first = false
      return { status: 403, body: { reason: 'ExpiredProviderToken' } }
    })
    expect(await apns.client().send(push(), credentials)).toEqual({ ok: true })
    expect(apns.pushes).toHaveLength(2)
  })

  it('does not send more than 4096 bytes', async () => {
    const payload = { text: 'x'.repeat(4_096) }
    expect(await apns.client().send(push({ payload }), credentials)).toMatchObject({
      reason: 'PayloadTooLarge',
    })
    expect(apns.pushes).toHaveLength(0)
  })

  it('tells "never sent" from "no answer", and works again after both', async () => {
    const gone = new ApnsClient({
      origins: { sandbox: 'http://127.0.0.1:1', production: 'http://127.0.0.1:1' },
    })
    expect(await gone.send(push(), credentials)).toEqual({
      ok: false,
      reason: 'Unreachable',
      kind: 'later',
    })
    const client = apns.client({ requestTimeoutMs: 100 })
    apns.answer(() => 'silence')
    expect(await client.send(push(), credentials)).toEqual({
      ok: false,
      reason: 'Timeout',
      kind: 'later',
      maybeSent: true,
    })
    apns.answer(() => ({ status: 200 }))
    expect(await client.send(push(), credentials)).toEqual({ ok: true })
  })

  it('never answers with the key, whatever the key is', async () => {
    const answer = await apns.client().send(push(), { ...credentials, key: 'SECRET-MARKER' })
    expect(answer).toEqual({ ok: false, reason: 'InvalidKey', kind: 'refused' })
  })

  it('takes a P-256 private key only', () => {
    expect(isApnsKey(key)).toBe(true)
    expect(isApnsKey(publicKey)).toBe(false)
    expect(isApnsKey('not a key')).toBe(false)
  })
})
