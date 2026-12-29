import '@podium/client-graph/synced-models'
import { autorun } from 'mobx'
import { afterEach, describe, expect, it } from 'vitest'
import { MobxPool } from '../pool'
import { needsYou } from './needs-you'
import { firstLine, needsYouQuestion } from './needs-you-question'

const NOW = Date.parse('2026-11-01T12:00:00Z')
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString()
let pool: MobxPool | undefined
afterEach(() => pool?.dispose())

function question(session: object | null, issue: object = {}): string | null | undefined {
  const rows: object[] = [
    {
      kind: 'issue',
      id: 'task',
      value: {
        id: 'task',
        seq: 1,
        title: 'Task',
        stage: 'in_progress',
        audience: 'human',
        repoPath: '/synthetic',
        deps: [],
        createdAt: at(600),
        updatedAt: at(500),
        ...issue,
      },
    },
  ]
  if (session)
    rows.push({
      kind: 'session',
      id: 'agent',
      value: {
        sessionId: 'agent',
        issueId: 'task',
        cwd: '/synthetic',
        agentKind: 'claude-code',
        status: 'live',
        archived: false,
        lastActiveAt: at(1),
        createdAt: at(600),
        ...session,
      },
    })
  pool = new MobxPool({ selectedIssueId: null, coarseNow: NOW })
  pool.apply({ type: 'replace', rows: rows as never })
  let value: string | null | undefined
  autorun(() => {
    const entry = needsYou(pool!).entries[0]
    value = entry && needsYouQuestion(pool!, entry)
  })()
  return value
}

describe('needsYouQuestion', () => {
  it('quotes the question an agent asks', () => {
    expect(
      question({
        agentState: {
          phase: 'needs_user',
          since: at(4),
          need: {
            kind: 'question',
            summary: 'A question',
            interview: { questions: [{ question: 'Keep the old key?', options: [] }] },
          },
        },
      }),
    ).toBe('Keep the old key?')
  })

  it('shows the command a permission is for', () => {
    expect(
      question({
        agentState: {
          phase: 'needs_user',
          since: at(4),
          need: {
            kind: 'permission',
            summary: 'Bash',
            ask: { toolName: 'Bash', detail: 'pod install' },
          },
        },
      }),
    ).toBe('pod install')
  })

  it('takes the first line of an offer', () => {
    expect(
      question({
        offer: { message: '\nReady to merge\nAll tests pass', createdAt: at(4), actions: [] },
      }),
    ).toBe('Ready to merge')
  })

  it('says what went wrong, in the provider words when there are any', () => {
    const error = { class: 'rate_limit', retryable: true }
    const failed = (extra: object) =>
      question({
        agentState: { phase: 'errored', since: at(4), error: { ...error, ...extra } },
      })
    expect(failed({ detail: 'Try again in 12 minutes.' })).toBe('Try again in 12 minutes.')
    expect(failed({})).toBe('Rate limited')
  })

  it('quotes what a task without an agent asks, and says nothing when it asks nothing', () => {
    expect(question(null, { needsHuman: true, asked: { question: 'Which region first?' } })).toBe(
      'Which region first?',
    )
    expect(question(null, { needsHuman: true })).toBeNull()
  })
})

describe('firstLine', () => {
  it('skips blank lines and collapses spaces', () => {
    expect(firstLine('\n  two   words \nmore')).toBe('two words')
    expect(firstLine('  \n')).toBeNull()
  })
})
