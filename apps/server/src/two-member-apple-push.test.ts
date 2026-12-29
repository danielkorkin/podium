/**
 * APPLE PUSH, WITH TWO MEMBERS (POD-177): through the production routes with each member's own
 * login. Only an admin sets the key, no answer carries it, and a phone's registration goes with
 * its sign-in, however that sign-in ends. Nothing here is sent to Apple: no phone gives a token.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testApnsKey } from './test-support/fake-apns'
import {
  MEMBERS,
  type MemberName,
  startTwoMemberInstance,
  type TwoMemberInstance,
} from './test-support/two-member-instance'

const BUNDLE = 'com.example.podium'
const { key } = testApnsKey()
/** A line of the key itself, which must be in no answer. */
const MARKER = key.split('\n')[1] ?? key

let f: TwoMemberInstance
beforeAll(async () => {
  f = await startTwoMemberInstance()
}, 60_000)
afterAll(async () => await f?.close())

const configure = async (who: MemberName) =>
  await (await f.as(who)).trpc.applePush.configure.mutate({
    key,
    keyId: 'ABCDE12345',
    teamId: 'TEAM123456',
    bundleId: BUNDLE,
  })

async function send(cookie: string, method: string, path: string, body?: unknown) {
  return await fetch(new URL(path, f.origin), {
    method,
    headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
}

const phonesOf = async (who: MemberName) =>
  await f.handle.registry.sessionStore.pushDevices.ofMember(MEMBERS[who].id)

/** A new sign-in of `who` with a phone registered on it. */
async function phone(who: MemberName): Promise<string> {
  const cookie = await f.signInDevice(who)
  const answer = await send(cookie, 'POST', '/auth/push-device', {
    bundleId: BUNDLE,
    environment: 'sandbox',
    private: true,
  })
  expect(answer.status).toBe(200)
  expect(await phonesOf(who)).toHaveLength(1)
  return cookie
}

const currentSignIn = async (cookie: string): Promise<string> => {
  const body = (await (await send(cookie, 'GET', '/auth/client-sessions')).json()) as {
    signIns: { id: string; current: boolean }[]
  }
  const mine = body.signIns.find((signIn) => signIn.current)
  if (!mine) throw new Error('no current sign-in')
  return mine.id
}

describe('Apple push on a server with two members', () => {
  it('only an admin sets it up, and every member learns the bundle ID', async () => {
    const bob = await f.as('bob')
    await expect(configure('bob')).rejects.toThrow()
    await expect(bob.trpc.applePush.settings.query()).rejects.toThrow()
    await expect(bob.trpc.applePush.sendTest.mutate({})).rejects.toThrow()
    expect(await bob.trpc.applePush.status.query()).toEqual({ configured: false })
    const answer = await configure('alice')
    const settings = await (await f.as('alice')).trpc.applePush.settings.query()
    expect(settings).toMatchObject({ configured: true, keyId: 'ABCDE12345', teamId: 'TEAM123456' })
    const status = await bob.trpc.applePush.status.query()
    expect(status).toEqual({ configured: true, bundleId: BUNDLE })
    expect(JSON.stringify([answer, settings, status])).not.toContain(MARKER)
  })

  it.each([
    ['signs out', async (cookie: string) => await send(cookie, 'POST', '/auth/logout')],
    [
      'removes the device',
      async (cookie: string) =>
        await send(cookie, 'POST', '/auth/client-sessions/revoke', {
          id: await currentSignIn(cookie),
        }),
    ],
    [
      'loses the sign-in to an admin',
      async (cookie: string) =>
        await send(await f.signInDevice('alice'), 'POST', '/auth/admin/sign-ins/revoke', {
          id: await currentSignIn(cookie),
        }),
    ],
  ])('a member who %s has no registered phone', async (_name, end) => {
    const cookie = await phone('bob')
    expect((await end(cookie)).ok).toBe(true)
    await expect.poll(async () => await phonesOf('bob')).toEqual([])
    const again = await send(cookie, 'POST', '/auth/push-device', {
      bundleId: BUNDLE,
      environment: 'sandbox',
    })
    expect(again.status).toBe(401)
  })
})
