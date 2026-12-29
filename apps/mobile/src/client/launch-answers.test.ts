import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const ask = vi.hoisted(() => ({ readiness: vi.fn(), auth: vi.fn() }))
vi.mock('./readiness', () => ({ fetchServerReadiness: ask.readiness }))
vi.mock('./auth', () => ({ probeAuth: ask.auth }))

import { askAhead, authAnswer, orLate, readinessAnswer } from './launch-answers'

const ORIGIN = 'https://podium.example'
beforeEach(() => {
  vi.useFakeTimers()
  ask.readiness.mockResolvedValue({ state: 'ready' })
  ask.auth.mockResolvedValue({ kind: 'ready' })
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

it('asks the server once for the gates that follow', async () => {
  expect(await askAhead(ORIGIN, 'token', 'ws')).toBe(true)
  await readinessAnswer(ORIGIN)
  await authAnswer(ORIGIN, 'token', 'ws')
  expect(ask.readiness).toHaveBeenCalledTimes(1)
  expect(ask.auth).toHaveBeenCalledTimes(1)
  // A retry asks again.
  await readinessAnswer(ORIGIN)
  await authAnswer(ORIGIN, 'token', 'ws')
  expect(ask.readiness).toHaveBeenCalledTimes(2)
  expect(ask.auth).toHaveBeenCalledTimes(2)
})

it.each([
  ['another sign-in', ORIGIN, 'other', 'ws'],
  ['another workspace', ORIGIN, 'token', 'ws2'],
  ['another server', 'https://other.example', 'token', 'ws'],
])('never answers for %s', async (_, origin, bearer, workspace) => {
  await askAhead(ORIGIN, 'token', 'ws')
  await authAnswer(origin, bearer, workspace)
  expect(ask.auth).toHaveBeenLastCalledWith(origin, bearer, workspace)
  expect(ask.auth).toHaveBeenCalledTimes(2)
})

it('asks again when the answer is old', async () => {
  await askAhead(ORIGIN, 'token', undefined)
  vi.advanceTimersByTime(6_000)
  await authAnswer(ORIGIN, 'token', undefined)
  expect(ask.auth).toHaveBeenCalledTimes(2)
})

it('reports a server that did not answer, without throwing', async () => {
  ask.readiness.mockRejectedValueOnce(new TypeError('Network request failed'))
  expect(await askAhead(ORIGIN, 'token', undefined)).toBe(false)
})

it('stops waiting after the limit, and not before', async () => {
  const slow = orLate(
    new Promise<string>((resolve) => setTimeout(() => resolve('answer'), 900)),
    400,
  )
  await vi.advanceTimersByTimeAsync(400)
  expect(await slow).toBe('late')
  const quick = orLate(
    new Promise<string>((resolve) => setTimeout(() => resolve('answer'), 300)),
    400,
  )
  await vi.advanceTimersByTimeAsync(300)
  expect(await quick).toBe('answer')
})
