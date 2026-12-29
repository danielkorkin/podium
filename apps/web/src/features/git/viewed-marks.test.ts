import { describe, expect, it } from 'vitest'
import { parseMarks, stillViewed, VIEWED_TASK_LIMIT, withMark } from './viewed-marks'

describe('viewed marks', () => {
  it('hold only while the file is what was read', () => {
    const committed = { contents: 'a..b', diff: '10:x' }
    expect(stillViewed(committed, { contents: 'a..b' }, undefined)).toBe(true)
    expect(stillViewed(committed, { contents: 'a..c' }, undefined)).toBe(false)
    // Changed on disk since: only reading it again can tell.
    expect(stillViewed(committed, {}, undefined)).toBe(false)
    expect(stillViewed(committed, {}, '10:x')).toBe(true)
    expect(stillViewed(committed, {}, '11:y')).toBe(false)
    // Two unknowns are not a match.
    expect(stillViewed({}, {}, undefined)).toBe(false)
    expect(stillViewed(undefined, { contents: 'a..b' }, '10:x')).toBe(false)
  })

  it('are kept per task, for the tasks read last', () => {
    let marks = {}
    for (let i = 0; i <= VIEWED_TASK_LIMIT; i++)
      marks = withMark(marks, `task-${i}`, 'a.ts', { diff: '1' }, i)
    expect(Object.keys(marks)).toHaveLength(VIEWED_TASK_LIMIT)
    expect(marks).not.toHaveProperty('task-0')
    marks = withMark(marks, 'task-5', 'a.ts', null, 99)
    expect(marks).not.toHaveProperty('task-5')
  })

  it('read as none from anything unreadable', () => {
    expect(parseMarks('{')).toEqual({})
    expect(parseMarks('[]')).toEqual({})
    expect(parseMarks(null)).toEqual({})
  })
})
