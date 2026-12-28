import { expect, it, vi } from 'vitest'
import { type IssuePullAnswer, type IssuePullPorts, IssuePullView } from './issue-pull-view'

const url = 'https://github.com/acme/widgets/pull/7'
const JOB = 'https://github.com/acme/widgets/actions/runs/1/job/2'
const pull = (over: Record<string, unknown> = {}) =>
  ({
    github: { state: 'ready' },
    pull: {
      number: 7,
      url,
      state: 'open',
      headBranch: 'issue/1',
      review: 'required',
      checks: { state: 'pending', passed: 0, failed: 0, pending: 1 },
      checkRuns: [],
      comments: [],
      ...over,
    },
  }) as unknown as IssuePullAnswer
const check = { name: 'test', state: 'failing' as const, url: JOB }
const comment = (body: string, at = 1) => ({
  author: 'octo',
  body,
  truncated: false,
  createdAt: `2026-12-0${at}T00:00:00Z`,
  url: `${url}#c${at}`,
})
const thread = {
  id: 'T1',
  path: 'src/a.ts',
  line: 4,
  outdated: false,
  comments: [comment('Why?'), comment('Still wrong', 2)],
}
const ready = { state: 'ready' as const }

const mocks = () => ({
  read: vi.fn(async (_number: number) => pull()),
  readThreads: vi.fn(async () => ({ github: ready, threads: [thread], more: false })),
  readLog: vi.fn(async () => ({ github: ready, log: 'Error: no' })),
  send: vi.fn(async (_body: string, _key: string) => {}),
  refreshSignal: (_changed: () => void) => () => {},
})
const ports = (over: Partial<IssuePullPorts> = {}) =>
  Object.assign(mocks(), over) as ReturnType<typeof mocks>
const opened = async (over: Partial<IssuePullPorts> = {}) => {
  const given = ports(over)
  const view = new IssuePullView(url, given)
  view.open()
  await vi.waitFor(() => expect(view.pull).toBeDefined())
  await vi.waitFor(() => expect(view.loading).toBe(false))
  return { view, ...given }
}
const settle = () => vi.waitFor(() => new Promise((done) => setTimeout(done)))

it('reads once on open, again on its signal, and keeps the last reading when that fails', async () => {
  let changed = () => {}
  const given = ports({
    refreshSignal: (listener) => {
      changed = listener
      return () => {}
    },
  })
  const view = new IssuePullView(url, given)
  view.open()
  await vi.waitFor(() => expect(view.threads).toHaveLength(1))
  expect(given.read.mock.calls).toEqual([[7]])
  expect([view.checksText, view.reviewText]).toEqual(['Checks: 1 running', 'Review needed'])

  given.read.mockResolvedValueOnce({ github: { state: 'logged-out' }, pull: null })
  changed()
  await vi.waitFor(() => expect(view.request.error).not.toBeNull())
  expect(view.state).toBe('open')
  expect(given.readThreads).toHaveBeenCalledTimes(1)

  given.read.mockResolvedValueOnce(pull({ state: 'merged', checkRuns: [check] }))
  await settle()
  changed()
  await vi.waitFor(() => expect(view.state).toBe('merged'))
  // Nothing is left to do on it, so nothing more is read or shown.
  expect([view.checksText, view.failing, view.threads]).toEqual([undefined, [], []])
  expect(given.readThreads).toHaveBeenCalledTimes(1)
  view.close()
  expect(view.pull).toBeUndefined()
})

it('drops an answer that arrives after the page closed', async () => {
  let answer: (value: IssuePullAnswer) => void = () => {}
  const given = ports({ read: () => new Promise((resolve) => (answer = resolve)) })
  const read = vi.spyOn(given, 'read')
  const view = new IssuePullView(url, given)
  view.open()
  await vi.waitFor(() => expect(read).toHaveBeenCalled())
  view.close()
  answer(pull())
  await settle()
  expect(view.pull).toBeUndefined()
  expect(given.readThreads).not.toHaveBeenCalled()
})

it('asks nothing about an address that is no pull request', async () => {
  const given = ports()
  const view = new IssuePullView('https://git.example.test/a/b/pulls/7', given)
  view.open()
  await settle()
  expect(given.read).not.toHaveBeenCalled()
  view.close()
})

it('counts what the checks came to, and shows comments with words, newest first', async () => {
  const { view } = await opened({
    read: async () =>
      pull({
        checks: { state: 'failing', passed: 3, failed: 1, pending: 2 },
        checkRuns: [check, { ...check, name: 'lint', state: 'passing' }],
        comments: [comment('one'), comment(' ', 2), comment('three', 3)],
      }),
  })
  expect(view.checksText).toBe('Checks: 1 failing, 2 running, 3 passing')
  expect(view.failing).toEqual([check])
  expect(view.comments.map((it) => it.body)).toEqual(['three', 'one'])
})

it('reads a log when it is opened, once, and again after a failure', async () => {
  const { view, readLog } = await opened()
  expect(view.openLog({ ...check, url: 'https://ci.example.test/1' })).toBeUndefined()
  readLog.mockRejectedValueOnce(new Error('offline'))
  view.openLog(check)
  await vi.waitFor(() => expect(view.logOf(check)?.error).toBe('offline'))
  view.openLog(check)
  await vi.waitFor(() => expect(view.logOf(check)?.answer).toBe('Error: no'))
  view.openLog(check)
  expect(readLog.mock.calls).toEqual([[2], [2]])
})

it('sends a failing check with its log, once', async () => {
  const { view, send, readLog } = await opened()
  const first = view.sendChecks([check])
  const key = view.checksKey([check])
  expect(view.sendState(key)).toBe('sending')
  await Promise.all([first, view.sendChecks([check])])
  expect(view.sendState(key)).toBe('sent')
  expect(send).toHaveBeenCalledTimes(1)
  expect(send.mock.calls[0]?.[0]).toContain('acme/widgets#7 (branch issue/1)')
  expect(send.mock.calls[0]?.[0]).toContain('> Error: no')
  // Another run of the check is another failure.
  expect(view.sendState(view.checksKey([{ ...check, url: `${JOB}3` }]))).toBeUndefined()

  readLog.mockRejectedValue(new Error('offline'))
  await view.sendChecks([{ ...check, url: `${JOB}3` }])
  expect(send.mock.calls[1]?.[0]).toContain('> Failed: test')
})

it('can send again after a refusal, under the same key', async () => {
  const { view, send } = await opened()
  send.mockRejectedValueOnce(new Error('No agent'))
  await expect(view.sendThread(thread)).rejects.toThrow('No agent')
  expect(view.sendState(view.threadKey(thread))).toBeUndefined()
  await view.sendThread(thread)
  expect(send.mock.calls[0]).toEqual(send.mock.calls[1])
  expect(send.mock.calls[0]?.[0]).toContain('src/a.ts:4')
  expect(send.mock.calls[0]?.[0]).toMatch(/Why\?[\s\S]*Still wrong/)
  await view.sendComment(comment('Rename it'))
  expect(send.mock.calls[2]?.[0]).toContain('> Rename it')
})
