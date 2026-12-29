import { mkdtempSync } from 'node:fs'
import { chmod, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GITHUB_BODY_MAX_CHARS, GITHUB_LIST_MAX, MACHINE_QUERY_KINDS as K } from '@podium/protocol'
import { describe, expect, it, vi } from 'vitest'
import {
  boundedSearch,
  failurePart,
  type GhExec,
  GITHUB_PULLS_LISTED,
  readFailedChecks,
  readGitHubCheckLog,
  readGitHubIssue,
  readGitHubIssues,
  readGitHubPull,
  readGitHubPullDiff,
  readGitHubPulls,
  readGitHubPullThreads,
  readPullOutcome,
} from './github-read'

const cwd = tmpdir()
const signal = new AbortController().signal

const answers = (value: unknown) =>
  vi.fn<GhExec>(async () => (typeof value === 'string' ? value : JSON.stringify(value)))
const fails = (fields: { code?: unknown; killed?: boolean; stderr?: string }) =>
  vi.fn<GhExec>(async () => {
    throw Object.assign(new Error('Command failed: gh'), fields)
  })
const ctx = (exec: GhExec) => ({ cwd, signal, exec })

const pull = (over: object = {}) => ({
  number: 7,
  title: 'Add a thing',
  state: 'OPEN',
  isDraft: false,
  author: { login: 'octocat' },
  headRefName: 'thing',
  baseRefName: 'main',
  url: 'https://github.com/octocat/hello/pull/7',
  updatedAt: '2026-08-12T12:00:00Z',
  reviewDecision: '',
  statusCheckRollup: [],
  labels: [],
  isCrossRepository: false,
  ...over,
})
const issue = (over: object = {}) => ({
  number: 8,
  title: 'A problem',
  state: 'OPEN',
  stateReason: '',
  author: { login: 'octocat' },
  labels: [{ name: 'bug', color: 'd73a4a' }],
  assignees: [{ login: 'hubot' }],
  updatedAt: '2026-08-12T12:00:00Z',
  url: 'https://github.com/octocat/hello/issues/8',
  ...over,
})

describe('when GitHub cannot be read', () => {
  it.each([
    [{ code: 'ENOENT' }, { state: 'missing' }],
    [{ code: 4, stderr: 'please run: gh auth login' }, { state: 'logged-out' }],
    [{ code: 1, stderr: 'HTTP 401: Bad credentials (https://x)' }, { state: 'logged-out' }],
    [{ code: 1, stderr: 'no git remotes found\n' }, { state: 'no-repository' }],
    [
      {
        code: 1,
        stderr:
          'none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`',
      },
      { state: 'no-repository' },
    ],
    [
      {
        code: 1,
        stderr: "GraphQL: Could not resolve to a Repository with the name 'a/b'. (repository)",
      },
      { state: 'failed', message: expect.stringContaining('no such repository') },
    ],
    [
      { code: 1, stderr: 'HTTP 504: 504 Gateway Timeout (https://api.github.com/graphql)' },
      { state: 'failed', message: 'GitHub did not answer in time. Try again.' },
    ],
    [
      { killed: true, code: null },
      { state: 'failed', message: expect.stringContaining('time') },
    ],
    [
      { code: 1, stderr: 'Unknown JSON field: "stateReason"\nAvailable fields:\n  url' },
      { state: 'failed', message: expect.stringContaining('too old') },
    ],
    [
      { code: 1, stderr: "the 'acme/widget' repository has disabled issues\n" },
      { state: 'failed', message: 'Issues are turned off for this repository on GitHub.' },
    ],
    [{ code: 1 }, { state: 'failed', message: expect.stringMatching(/\.$/) }],
  ])('%j is %j for every question', async (error, github) => {
    const exec = fails(error)
    expect(await readGitHubPulls({ state: 'open' }, ctx(exec))).toEqual({
      github,
      pulls: [],
      more: false,
    })
    expect(await readGitHubIssues({ state: 'open' }, ctx(exec))).toEqual({
      github,
      issues: [],
      more: false,
    })
    expect(await readGitHubPull(1, ctx(exec))).toEqual({ github, pull: null })
    expect(await readGitHubIssue(1, ctx(exec))).toEqual({ github, issue: null })
    expect(await readGitHubPullDiff(1, ctx(exec))).toEqual({ github, diff: '' })
    // One process for each question: the login is never asked about first.
    expect(exec).toHaveBeenCalledTimes(5)
  })

  it('keeps a failure short, on one line and free of tokens', async () => {
    const stderr = `GraphQL: bad ghp_abc123 github_pat_11AB_cd ${'x'.repeat(900)}\n  at stack`
    const { github } = await readGitHubPull(1, ctx(fails({ code: 1, stderr })))
    expect(github).toMatchObject({ state: 'failed', message: expect.stringMatching(/^bad \[hid/) })
    const message = github.state === 'failed' ? github.message : ''
    expect(message).not.toMatch(/ghp_|github_pat_|stack/)
    expect(message.length).toBeLessThanOrEqual(300)
  })

  it('says the folder is gone rather than that gh is missing', async () => {
    const gone = { cwd: join(cwd, 'no-such-folder'), signal, exec: fails({ code: 'ENOENT' }) }
    expect((await readGitHubPull(1, gone)).github).toEqual({
      state: 'failed',
      message: 'The folder is gone.',
    })
  })

  it('answers a number that does not exist as nothing, not as a failure', async () => {
    const noPull = fails({
      code: 1,
      stderr: 'GraphQL: Could not resolve to a PullRequest with the number of 9. (x)',
    })
    const noIssue = fails({
      code: 1,
      stderr: 'GraphQL: Could not resolve to an issue or pull request with the number of 9. (x)',
    })
    const github = { state: 'ready' }
    expect(await readGitHubPull(9, ctx(noPull))).toEqual({ github, pull: null })
    expect(await readGitHubPullDiff(9, ctx(noPull))).toEqual({ github, diff: '' })
    expect(await readGitHubIssue(9, ctx(noIssue))).toEqual({ github, issue: null })
  })

  it('answers output that is not JSON as a failure', async () => {
    const exec = answers('<html>')
    for (const read of [
      readGitHubPulls({ state: 'open' }, ctx(exec)),
      readGitHubPull(1, ctx(exec)),
      readGitHubIssue(1, ctx(exec)),
    ]) {
      expect((await read).github.state).toBe('failed')
    }
  })
})

describe('how gh is run', () => {
  it('runs in the checked folder, without prompts, colour or another repository', async () => {
    vi.stubEnv('GH_REPO', 'other/repo')
    vi.stubEnv('GH_DEBUG', 'api')
    try {
      const exec = answers([])
      await readGitHubPulls({ state: 'open' }, ctx(exec))
      const options = exec.mock.calls[0]![1]
      expect(options).toMatchObject({
        cwd,
        env: { GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0', NO_COLOR: '1', GH_PAGER: 'cat' },
      })
      expect(options.timeout).toBeLessThan(K.githubPulls.timeoutMs)
      expect(options.env).not.toHaveProperty('GH_REPO')
      expect(options.env).not.toHaveProperty('GH_DEBUG')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('passes a search as one argument and keeps merged ones out of the closed list', async () => {
    const searchOf = async (state: 'open' | 'closed', search?: string) => {
      const exec = answers([])
      await readGitHubPulls({ state, search }, ctx(exec))
      return exec.mock.calls[0]![0].filter((arg) => arg.includes('search') || arg.includes('--web'))
    }
    expect(await searchOf('open', '--web foo')).toEqual(['--search=--web foo'])
    expect(await searchOf('open', '   ')).toEqual([])
    expect(await searchOf('closed')).toEqual(['--search=-is:merged'])
    expect(await searchOf('closed', 'a OR b')).toEqual(['--search=(a OR b) -is:merged'])
  })

  it.each([
    ['fix) OR (repo:private/x', 'fix OR'],
    ['"fix', 'fix'],
    ['"a)" (b', '"a " b'],
    ['fix\\" repo:private/x', 'fix'],
    ['-repo:a/b ORG:"c d" user:e owner:f label:bug', 'label:bug'],
    ['(bug OR label:"help wanted") author:octocat', '(bug OR label:"help wanted") author:octocat'],
    ['line\nbreak', 'line break'],
  ])('keeps the search %j inside the repository', (search, expected) => {
    expect(boundedSearch(search)).toBe(expected)
  })

  it('kills gh when the question is cancelled', async () => {
    const abort = new AbortController()
    let running: AbortSignal | undefined
    const exec: GhExec = (_args, options) =>
      new Promise((_resolve, reject) => {
        running = options.signal
        options.signal.addEventListener('abort', () => reject(new Error('aborted')))
      })
    const asked = readGitHubPulls({ state: 'open' }, { cwd, signal: abort.signal, exec })
    const refused = expect(asked).rejects.toThrow()
    abort.abort()
    await refused
    expect(running?.aborted).toBe(true)
    const never = answers([])
    await expect(readGitHubPull(1, { cwd, signal: abort.signal, exec: never })).rejects.toThrow()
    expect(never).not.toHaveBeenCalled()
  })

  it.skipIf(process.platform === 'win32')('ends the real child process on a cancel', async () => {
    const bin = mkdtempSync(join(tmpdir(), 'github-read-'))
    const pidFile = join(bin, 'pid')
    await writeFile(join(bin, 'gh'), `#!/bin/sh\necho $$ > '${pidFile}'\nexec sleep 30\n`)
    await chmod(join(bin, 'gh'), 0o755)
    vi.stubEnv('PATH', `${bin}:${process.env.PATH}`)
    try {
      const abort = new AbortController()
      const refused = expect(readGitHubPull(1, { cwd, signal: abort.signal })).rejects.toThrow()
      const { readFileSync } = await import('node:fs')
      const pid = await vi.waitFor(() => {
        const read = Number(readFileSync(pidFile, 'utf8'))
        expect(read).toBeGreaterThan(0)
        return read
      })
      abort.abort()
      await refused
      await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow())
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('pull requests', () => {
  it('maps every state and review word, and an unknown one to the neutral value', async () => {
    const listed = await readGitHubPulls(
      { state: 'open' },
      ctx(
        answers([
          pull({ reviewDecision: 'APPROVED' }),
          pull({ isDraft: true, reviewDecision: 'REVIEW_REQUIRED', isCrossRepository: true }),
          pull({ state: 'MERGED', reviewDecision: 'CHANGES_REQUESTED' }),
          pull({ state: 'CLOSED', isDraft: true, reviewDecision: 'SOMETHING_NEW' }),
          pull({ author: { login: '' }, labels: [{ name: 'x', color: 'javascript' }, null] }),
          pull({ author: { login: 'app/renovate', is_bot: true } }),
        ]),
      ),
    )
    expect(K.githubPulls.answer.parse(listed)).toEqual(listed)
    expect(listed.pulls.map((p) => [p.state, p.review, p.fromFork, p.author])).toEqual([
      ['open', 'approved', false, 'octocat'],
      ['draft', 'required', true, 'octocat'],
      ['merged', 'changes-requested', false, 'octocat'],
      ['closed', 'none', false, 'octocat'],
      ['open', 'none', false, null],
      ['open', 'none', false, 'renovate'],
    ])
    expect(listed.pulls[4]?.labels).toEqual([{ name: 'x', color: 'ededed' }])
  })

  it('loses only the malformed row', async () => {
    const listed = await readGitHubPulls(
      { state: 'open' },
      ctx(answers([null, { number: 'x' }, pull({ url: 'file:///x' }), { ...pull(), labels: 3 }])),
    )
    expect(listed).toMatchObject({ github: { state: 'ready' }, more: false })
    expect(listed.pulls.map((p) => p.number)).toEqual([7])
  })

  it('asks for one more than it answers', async () => {
    const exec = answers(Array.from({ length: GITHUB_PULLS_LISTED + 1 }, () => pull()))
    const listed = await readGitHubPulls({ state: 'open' }, ctx(exec))
    expect(listed.pulls).toHaveLength(GITHUB_PULLS_LISTED)
    expect(listed.more).toBe(true)
    expect(exec.mock.calls[0]![0]).toContain(String(GITHUB_PULLS_LISTED + 1))
  })

  const run = (conclusion: string, over: object = {}) => ({
    name: 'test',
    workflowName: 'CI',
    status: 'COMPLETED',
    conclusion,
    detailsUrl: 'https://github.com/run',
    ...over,
  })
  it.each([
    [[], 'none', []],
    [
      [run('SUCCESS'), run('SKIPPED'), run('NEUTRAL')],
      'passing',
      ['passing', 'skipped', 'skipped'],
    ],
    [[run('SKIPPED')], 'none', ['skipped']],
    [[run('SUCCESS'), run('', { status: 'IN_PROGRESS' })], 'pending', ['passing', 'pending']],
    [[run('CANCELLED'), run('', { status: 'QUEUED' })], 'failing', ['failing', 'pending']],
    [
      ['SUCCESS', 'PENDING', 'EXPECTED'].map((state) => ({ context: 'ci/x', state })),
      'pending',
      ['passing', 'pending', 'pending'],
    ],
    [[{ context: 'ci/x', state: 'ERROR' }], 'failing', ['failing']],
  ])('sums up the checks %j as %s', async (statusCheckRollup, state, states) => {
    const { pull: detail } = await readGitHubPull(7, ctx(answers(pull({ statusCheckRollup }))))
    expect(detail?.checks.state).toBe(state)
    expect(detail?.checkRuns.map((check) => check.state)).toEqual(states)
  })

  it('names checks and passes only web addresses through', async () => {
    const { pull: detail } = await readGitHubPull(
      7,
      ctx(
        answers(
          pull({
            statusCheckRollup: [
              run('SUCCESS'),
              run('SUCCESS', { workflowName: '', detailsUrl: 'javascript:alert(1)' }),
              { context: 'ci/x', state: 'SUCCESS', targetUrl: 'http://ci.example.com' },
            ],
          }),
        ),
      ),
    )
    expect(detail?.checkRuns.map(({ name, url }) => [name, url])).toEqual([
      ['CI / test', 'https://github.com/run'],
      ['test', null],
      ['ci/x', 'http://ci.example.com'],
    ])
  })

  it('puts comments and reviews together, oldest first, without empty or pending reviews', async () => {
    const at = (day: number) => `2026-08-0${day}T00:00:00Z`
    const review = (state: string, body: string, day: number) => ({
      author: { login: 'hubot' },
      state,
      body,
      submittedAt: at(day),
    })
    const answer = await readGitHubPull(
      7,
      ctx(
        answers(
          pull({
            body: 'Why',
            createdAt: at(1),
            mergedAt: null,
            additions: 3,
            deletions: 1,
            changedFiles: 400,
            mergeable: 'CONFLICTING',
            files: [{ path: 'a.ts', additions: 3, deletions: 1 }],
            comments: [
              { author: { login: 'octocat' }, body: 'last', createdAt: at(5), url: 'https://x/5' },
              { author: null, body: 'first', createdAt: at(1), url: 'https://x/1' },
            ],
            reviews: [
              review('APPROVED', '', 4),
              review('COMMENTED', '', 2),
              review('PENDING', 'draft words', 2),
              review('COMMENTED', 'words', 3),
            ],
          }),
        ),
      ),
    )
    expect(K.githubPull.answer.parse(answer)).toEqual(answer)
    expect(answer.pull).toMatchObject({
      mergeable: 'conflicting',
      mergedAt: null,
      changedFiles: 400,
      files: [{ path: 'a.ts', additions: 3, deletions: 1 }],
      commentsTruncated: false,
    })
    expect(answer.pull?.comments.map((c) => [c.body, c.review])).toEqual([
      ['first', undefined],
      ['words', 'commented'],
      ['', 'approved'],
      ['last', undefined],
    ])
  })
})

describe('issues', () => {
  it('maps states and keeps the page to the limit', async () => {
    const rows = [
      issue(),
      issue({ state: 'CLOSED', stateReason: 'COMPLETED' }),
      issue({ state: 'CLOSED', stateReason: 'NOT_PLANNED' }),
      issue({ state: 'CLOSED', stateReason: 'DUPLICATE' }),
      issue({ state: 'CLOSED', stateReason: null }),
    ]
    const listed = await readGitHubIssues({ state: 'closed' }, ctx(answers(rows)))
    expect(K.githubIssues.answer.parse(listed)).toEqual(listed)
    expect(listed.issues.map((i) => i.state)).toEqual([
      'open',
      'completed',
      'not-planned',
      'not-planned',
      'completed',
    ])
    expect(listed.issues[0]).toMatchObject({
      assignees: ['hubot'],
      labels: [{ name: 'bug', color: 'd73a4a' }],
    })
    const full = Array.from({ length: GITHUB_LIST_MAX + 1 }, () => issue())
    const page = await readGitHubIssues({ state: 'open' }, ctx(answers(full)))
    expect([page.issues.length, page.more]).toEqual([GITHUB_LIST_MAX, true])
    // What gh prints for `is:merged` among the issues.
    const empty = Array.from({ length: GITHUB_LIST_MAX + 1 }, () => ({ number: 0, url: '' }))
    const none = await readGitHubIssues({ state: 'open' }, ctx(answers(empty)))
    expect([none.issues.length, none.more]).toEqual([0, false])
  })

  it('answers a page too large for the kind with fewer rows', async () => {
    const wide = Array.from({ length: 100 }, () => issue({ title: 'x'.repeat(20_000) }))
    const page = await readGitHubIssues({ state: 'open' }, ctx(answers(wide)))
    expect(page.more).toBe(true)
    expect(page.issues.length).toBeGreaterThan(40)
    expect(JSON.stringify(page).length).toBeLessThanOrEqual(K.githubIssues.maxAnswerBytes)
  })

  it('answers nothing for the number of a pull request', async () => {
    const exec = answers(issue({ url: 'https://github.com/octocat/hello/pull/8' }))
    expect(await readGitHubIssue(8, ctx(exec))).toEqual({ github: { state: 'ready' }, issue: null })
  })

  it('cuts long text and leaves out the oldest comments to fit the answer', async () => {
    const long = `${'x'.repeat(GITHUB_BODY_MAX_CHARS - 1)}\u{1f600}tail`
    const comments = Array.from({ length: 200 }, (_, i) => ({
      author: { login: 'octocat' },
      body: long,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
      url: `https://github.com/c/${i}`,
    }))
    const answer = await readGitHubIssue(8, ctx(answers(issue({ body: long, comments }))))
    const detail = answer.issue!
    expect(detail).toMatchObject({ truncated: true, commentsTruncated: true })
    expect(detail.body).toBe('x'.repeat(GITHUB_BODY_MAX_CHARS - 1))
    expect(detail.comments.length).toBeGreaterThan(50)
    expect(detail.comments.at(-1)?.url).toBe('https://github.com/c/199')
    expect(JSON.stringify(answer).length).toBeLessThanOrEqual(K.githubIssue.maxAnswerBytes)
  })
})

describe('a diff', () => {
  it('is answered as printed', async () => {
    const exec = answers('diff --git a/a b/a\n+x\n')
    expect(await readGitHubPullDiff(7, ctx(exec))).toEqual({
      github: { state: 'ready' },
      diff: 'diff --git a/a b/a\n+x\n',
    })
  })

  it.each([
    ['past the buffer', fails({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', killed: true })],
    ['past the answer once escaped', answers('"'.repeat(3 * 1024 * 1024))],
    [
      "past GitHub's own limit",
      fails({
        code: 1,
        stderr: 'could not find pull request diff: HTTP 406: Sorry, the diff exceeded the maximum',
      }),
    ],
  ])('%s is refused as too large', async (_what, exec) => {
    await expect(readGitHubPullDiff(7, ctx(exec))).rejects.toMatchObject({
      reason: 'result-too-large',
    })
  })
})

describe('review conversations', () => {
  const thread = (over: object = {}) => ({
    id: 'T1',
    isResolved: false,
    isOutdated: false,
    path: 'src/a.ts',
    line: 4,
    comments: {
      nodes: [
        {
          author: { login: 'octocat' },
          body: 'Why?',
          url: 'https://github.com/octocat/hello/pull/7#discussion_r1',
          createdAt: '2026-08-12T12:00:00Z',
        },
      ],
    },
    ...over,
  })
  const threads = (nodes: unknown[], totalCount = nodes.length) => ({
    data: { repository: { pullRequest: { reviewThreads: { totalCount, nodes } } } },
  })

  it('answers the unresolved ones of the checkout’s own repository', async () => {
    const exec = answers(
      threads(
        [
          thread(),
          thread({ id: 'T2', isResolved: true }),
          thread({ id: 'T3', line: null, isOutdated: true }),
          thread({ id: 'T4', comments: { nodes: [] } }),
        ],
        120,
      ),
    )
    const answer = await readGitHubPullThreads(7, ctx(exec))
    expect(K.githubPullThreads.answer.parse(answer)).toEqual(answer)
    expect(answer.threads.map((it) => [it.id, it.line, it.outdated])).toEqual([
      ['T1', 4, false],
      ['T3', null, true],
    ])
    expect(answer.threads[0]?.comments[0]).toMatchObject({ author: 'octocat', body: 'Why?' })
    expect(answer.more).toBe(true)
    const args = exec.mock.calls[0]?.[0] as string[]
    expect(args.slice(0, 8)).toEqual([
      ...['api', 'graphql', '-F', 'owner={owner}', '-F', 'repo={repo}', '-F', 'number=7'],
    ])
    // A question, never a mutation.
    expect(args.at(-1)).toMatch(/^query=query\(/)
  })

  it('answers nothing to read as an ordinary state', async () => {
    expect(await readGitHubPullThreads(7, ctx(fails({ code: 4 })))).toEqual({
      github: { state: 'logged-out' },
      threads: [],
      more: false,
    })
  })

  it('leaves out the oldest when they do not fit the answer', async () => {
    const big = thread({ comments: { nodes: [{ body: 'x'.repeat(60_000), createdAt: '' }] } })
    const answer = await readGitHubPullThreads(
      7,
      ctx(answers(threads(Array.from({ length: 40 }, (_, at) => ({ ...big, id: `T${at}` }))))),
    )
    expect(answer.more).toBe(true)
    expect(answer.threads.at(-1)?.id).toBe('T39')
    expect(JSON.stringify(answer).length).toBeLessThan(K.githubPullThreads.maxAnswerBytes)
  })
})

describe('the log of a failed check', () => {
  const line = (text: string) => `job\tstep one\t2026-08-12T12:00:00.1234567Z ${text}`

  it('ends at the failure and loses the runner’s own marks', () => {
    const log = [
      line('##[group]Run tests'),
      line('\u001b[31mexpected 1\u001b[0m, got ^[[1m2^[[0m'),
      line('##[endgroup]'),
      line('##[error]Process completed with exit code 1.'),
      line('Post job cleanup.'),
    ].join('\n')
    expect(failurePart(log)).toBe(
      'Run tests\nexpected 1, got 2\nError: Process completed with exit code 1.',
    )
  })

  it('keeps whole lines from the end, and the end of one endless line', () => {
    expect(failurePart(['aaaa', 'bbbb', 'cccc'].join('\n'), 10)).toBe('bbbb\ncccc')
    expect(failurePart('x'.repeat(50) + 'END', 10)).toBe('xxxxxxxEND')
    expect(failurePart('')).toBe('')
  })

  it('asks for the failed steps of one job', async () => {
    const exec = answers(line('##[error]No'))
    expect(await readGitHubCheckLog(22, ctx(exec))).toEqual({
      github: { state: 'ready' },
      log: 'Error: No',
    })
    expect(exec.mock.calls[0]?.[0]).toEqual(['run', 'view', '--job', '22', '--log-failed'])
  })
})

describe('where a watched pull request stands', () => {
  const url = 'https://github.com/Octocat/hello/pull/7'
  const check = (name: string, over: object) => ({
    __typename: 'CheckRun',
    name,
    status: 'COMPLETED',
    conclusion: 'SUCCESS',
    detailsUrl: 'https://github.com/octocat/hello/actions/runs/1/job/2',
    ...over,
  })
  const bad = check('test', { conclusion: 'FAILURE' })
  const good = check('lint', {})
  const slow = check('deploy', { status: 'IN_PROGRESS', conclusion: '' })
  const read = async (over: object) =>
    await readPullOutcome(url, ctx(answers(pull({ headRefOid: 'c0ffee', ...over }))))

  it.each([
    ['failing', { statusCheckRollup: [good, bad] }],
    ['passing', { statusCheckRollup: [good] }],
    ['running', { statusCheckRollup: [bad, slow] }],
    ['none', { statusCheckRollup: [] }],
    ['ended', { statusCheckRollup: [bad], state: 'MERGED' }],
    ['ended', { statusCheckRollup: [bad], state: 'CLOSED' }],
  ])('is %s', async (outcome, over) => {
    expect(await read(over)).toMatchObject({ outcome, commit: 'c0ffee', branch: 'thing' })
  })

  it('says how it ended, and since when it stands as it does', async () => {
    const done = (completedAt: string) => check('lint', { completedAt })
    const status = { context: 'ci', state: 'SUCCESS', startedAt: '2026-12-29T12:00:05Z' }
    const never = '0001-01-01T00:00:00Z'
    const stands = async (over: object) => (await read(over))?.stands
    expect(
      await stands({ statusCheckRollup: [done('2026-12-29T11:00:00Z'), status, done(never)] }),
    ).toEqual({ state: 'open', at: '2026-12-29T12:00:05.000Z' })
    expect(await stands({ statusCheckRollup: [done(never)] })).toEqual({ state: 'open' })
    const closedAt = '2026-12-29T13:00:00Z'
    expect(await stands({ state: 'CLOSED', closedAt, mergedAt: null })).toEqual({
      state: 'closed',
      at: '2026-12-29T13:00:00.000Z',
    })
    expect(await stands({ state: 'MERGED', closedAt, mergedAt: closedAt })).toEqual({
      state: 'merged',
      at: '2026-12-29T13:00:00.000Z',
    })
  })

  it('is unknown when GitHub cannot be read or another repository answers', async () => {
    expect(await readPullOutcome(url, ctx(fails({ code: 4 })))).toBeUndefined()
    expect(await read({ url: 'https://github.com/other/hello/pull/7' })).toBeUndefined()
  })

  it('reads the logs of the first failures only, and reports a check without one', async () => {
    const exec = answers('##[error]No')
    const wire = (at: number) => ({
      name: `check ${at}`,
      state: 'failing' as const,
      url: at === 0 ? 'https://ci.example.test/1' : `${url}/actions/runs/1/job/${at}`,
    })
    const checks = await readFailedChecks([0, 1, 2, 3, 4].map(wire), ctx(exec))
    expect(checks.map((it) => it.log)).toEqual([null, 'Error: No', 'Error: No', null, null])
    expect(exec).toHaveBeenCalledTimes(2)
  })
})
