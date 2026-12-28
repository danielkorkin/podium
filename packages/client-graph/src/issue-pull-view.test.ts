import { expect, it, vi } from 'vitest'
import { type IssuePullAnswer, IssuePullView } from './issue-pull-view'

const url = 'https://github.com/acme/widgets/pull/7'
const pull = (over: Record<string, unknown> = {}) =>
  ({
    github: { state: 'ready' },
    pull: {
      number: 7,
      url,
      state: 'open',
      review: 'required',
      checks: { state: 'pending', passed: 0, failed: 0, pending: 1 },
      ...over,
    },
  }) as unknown as IssuePullAnswer

const settle = () => vi.waitFor(() => new Promise((done) => setTimeout(done)))

it('reads once on open, again on its signal, and keeps the last reading when that fails', async () => {
  let changed = () => {}
  const read = vi.fn(async (_number: number) => pull())
  const view = new IssuePullView(url, {
    read,
    refreshSignal: (listener) => {
      changed = listener
      return () => {}
    },
  })
  view.open()
  await vi.waitFor(() => expect(view.state).toBe('open'))
  expect(read.mock.calls).toEqual([[7]])
  expect([view.checksText, view.reviewText]).toEqual(['Checks running', 'Review needed'])

  read.mockResolvedValueOnce({ github: { state: 'logged-out' }, pull: null })
  changed()
  await vi.waitFor(() => expect(view.request.error).not.toBeNull())
  expect(view.state).toBe('open')

  read.mockResolvedValueOnce(pull({ state: 'merged' }))
  changed()
  await vi.waitFor(() => expect(view.state).toBe('merged'))
  expect(view.checksText).toBeUndefined()
  view.close()
  expect(view.pull).toBeUndefined()
})

it('drops an answer that arrives after the page closed', async () => {
  let answer: (value: IssuePullAnswer) => void = () => {}
  const read = vi.fn(() => new Promise<IssuePullAnswer>((resolve) => (answer = resolve)))
  const view = new IssuePullView(url, { refreshSignal: () => () => {}, read })
  view.open()
  await vi.waitFor(() => expect(read).toHaveBeenCalled())
  view.close()
  answer(pull())
  await settle()
  expect(view.pull).toBeUndefined()
})

it('asks nothing about an address that is no pull request', async () => {
  const read = vi.fn(async () => pull())
  const view = new IssuePullView('https://git.example.test/a/b/pulls/7', { read })
  view.open()
  await settle()
  expect(read).not.toHaveBeenCalled()
  view.close()
})
