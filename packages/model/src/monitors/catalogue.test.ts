import { describe, expect, it } from 'vitest'
import {
  MONITOR_EVENTS,
  monitorDurationMs,
  monitorEventNames,
  monitorLine,
  monitorMatches,
  monitorProblem,
  monitorSetting,
} from './catalogue'

const problem = (event: string, sourceKind: string, filter?: Record<string, string>) =>
  monitorProblem({ event, sourceKind: sourceKind as never, filter })

describe('the monitor catalogue', () => {
  it('names every event once, with a source and a one-line text', () => {
    expect(new Set(MONITOR_EVENTS.map((e) => e.event)).size).toBe(MONITOR_EVENTS.length)
    for (const e of MONITOR_EVENTS) {
      expect(e.sources.length, e.event).toBeGreaterThan(0)
      expect(e.text({ name: 'POD-1' }), e.event).toContain('POD-1')
      if (e.variant) expect(e.filters, e.event).toHaveProperty(e.variant)
    }
  })

  it('refuses what it does not know, in words', () => {
    expect(problem('session.finished', 'session')).toBeUndefined()
    expect(problem('issue.stage_changed:review', 'mine')).toBeUndefined()
    expect(problem('prompt.opened', 'mine', { kind: 'permission,question' })).toBeUndefined()
    expect(problem('session.napped', 'session')).toContain("no event 'session.napped'")
    expect(problem('issue.closed:done', 'issue')).toContain('no event')
    expect(problem('issue.closed', 'session')).toContain('cannot be watched on')
    expect(problem('session.started', 'mine', { colour: 'red' })).toContain("no filter 'colour'")
    expect(problem('session.started', 'mine', { constructor: 'x' })).toContain('no filter')
    expect(problem('prompt.opened', 'mine', { kind: 'shout' })).toContain("'shout' is not a value")
    expect(problem('session.started', 'mine', { agent: ' , ' })).toContain('has no value')
  })

  it('matches by name, by the :<value> form and by any of the values of a filter', () => {
    const moved = { event: 'issue.stage_changed', facts: { name: 'x', from: 'todo', to: 'review' } }
    expect(monitorMatches({ event: 'issue.stage_changed' }, moved)).toBe(true)
    expect(monitorMatches({ event: 'issue.stage_changed:review' }, moved)).toBe(true)
    expect(monitorMatches({ event: 'issue.stage_changed:done' }, moved)).toBe(false)
    const to = (value: string) =>
      monitorMatches({ event: 'issue.stage_changed', filter: { to: value } }, moved)
    expect(to('done, Review')).toBe(true)
    expect(to('done')).toBe(false)
    // A fact the source did not give is no match.
    expect(
      monitorMatches(
        { event: 'session.started', filter: { agent: 'codex' } },
        { event: 'session.started', facts: { name: 'x' } },
      ),
    ).toBe(false)
    expect(monitorEventNames('issue.stage_changed', moved.facts)).toEqual([
      'issue.stage_changed',
      'issue.stage_changed:review',
    ])
  })

  it('checks how often and how long, and knows what a setting is when it is not given', () => {
    expect(problem('timer.every', 'none')).toContain('needs --where every=')
    expect(problem('timer.every', 'none', { every: '1m' })).toContain('at most every 300 seconds')
    expect(problem('timer.every', 'none', { every: '30m' })).toBeUndefined()
    expect(problem('timer.every', 'mine', { every: '30m' })).toContain('cannot be watched on')
    expect(problem('timer.at', 'none', { at: 'soon' })).toContain('a date and time')
    expect(problem('session.quiet', 'mine', { for: '1m' })).toContain('is at least 5m')
    expect(problem('work.idle', 'session')).toContain('cannot be watched on')
    expect(problem('work.idle', 'mine', { below: 'two' })).toContain('a whole number')
    expect(monitorSetting({ event: 'session.quiet' }, 'for')).toBe('20m')
    expect(monitorSetting({ event: 'session.quiet', filter: { for: '1h' } }, 'for')).toBe('1h')
    for (const e of MONITOR_EVENTS)
      for (const f of Object.values(e.filters))
        if (f.format === 'duration' && f.default) {
          expect(monitorDurationMs(f.default), e.event).toBeGreaterThanOrEqual(f.minMs ?? 0)
        }
  })

  it('reads time spans and keeps other people’s words on one clean line', () => {
    expect(['90s', '30m', '2h', '1d'].map(monitorDurationMs)).toEqual([
      90_000, 1_800_000, 7_200_000, 86_400_000,
    ])
    expect(['0s', '5', 'soon', '-1m'].map(monitorDurationMs)).toEqual(Array(4).fill(undefined))
    expect(monitorLine('\n one `two`\u0007\nthree')).toBe('one two')
    expect(monitorLine('x'.repeat(50), 10)).toHaveLength(10)
  })
})
