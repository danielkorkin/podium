import { autorun } from 'mobx'
import { describe, expect, it, vi } from 'vitest'
import { MobxPool } from '../pool'
import { WorklistIssue } from './issue'
import { worklistView } from './view-model'
import { type RowVoiceInput, rowVoice, rowVoiceState } from './voice'
import { rowVoice as previousVoice } from './voice.before.test.fixture'

const base: RowVoiceInput = {
  decision: null,
  needs: null,
  working: false,
  showsChildProgress: false,
  progress: null,
  issue: { stage: 'in_progress' } as RowVoiceInput['issue'],
}

describe('Work voice projections', () => {
  it('preserves the former full voice across status, precedence, continuation and progress combinations', () => {
    const issues = [
      ...['backlog', 'planning', 'in_progress', 'review', 'done'].map((stage) => ({
        stage,
      })),
      ...['cancelled', 'duplicate', 'superseded'].map((closedReason) => ({
        stage: 'done',
        closedReason,
      })),
      {
        stage: 'done',
        closedReason: 'done',
        parentBranch: 'main',
        landedAt: '2026-10-29T12:00:00Z',
        landedSha: '1234567890ab',
      },
      { stage: 'in_progress', blocked: true },
    ] as RowVoiceInput['issue'][]
    for (const issue of issues)
      for (const decision of [null, 'merge', 'review'] as const)
        for (const phase of ['queued', 'waiting'] as const)
          for (const working of [false, true])
            for (const awaitingFirstPrompt of [false, true])
              for (const showsChildProgress of [false, true])
                for (const progress of [
                  null,
                  { done: 0, total: 1 },
                  { done: 1, total: 3 },
                  { done: 3, total: 3 },
                ])
                  for (const continuation of [null, { kind: 'continued', ref: 'POD-42' }]) {
                    const input = {
                      issue,
                      decision,
                      phase,
                      working,
                      awaitingFirstPrompt,
                      showsChildProgress,
                      progress,
                      continuation,
                    }
                    // What needs a person says so in one phrase with its reason;
                    // every other word, tone and tally is as it was.
                    const previous = previousVoice(input)
                    const needs =
                      decision === 'merge'
                        ? 'approve'
                        : (decision ?? (phase === 'waiting' ? 'answer' : null))
                    const expected =
                      previous.tone === 'needs'
                        ? { ...previous, word: `Needs you · ${needs}` }
                        : previous
                    expect(rowVoice({ ...input, needs })).toEqual(expected)
                    expect(rowVoiceState({ ...input, needs }).word).toBe(expected.word)
                  }
  })

  it('says an interrupted agent was stopped by the person, and never that it needs them', () => {
    expect(rowVoice({ ...base, stoppedByYou: true })).toMatchObject({
      tone: 'idle',
      word: 'Stopped by you',
    })
    // Another agent at work, or a real need, says more.
    expect(rowVoice({ ...base, stoppedByYou: true, working: true }).word).toBe('Working')
    expect(rowVoice({ ...base, stoppedByYou: true, needs: 'failed' })).toMatchObject({
      tone: 'error',
      word: 'Needs you · failed',
    })
  })

  it('reads progress for the word only when a finished child set can change it', () => {
    for (const patch of [
      { decision: 'review' as const, needs: 'review' as const },
      { decision: 'merge' as const, needs: 'approve' as const },
      { needs: 'answer' as const },
      { working: true },
      { awaitingFirstPrompt: true },
      { showsChildProgress: false },
      { issue: { stage: 'done' } as RowVoiceInput['issue'] },
      { continuation: { kind: 'duplicate', ref: 'POD-42' } },
    ]) {
      const input = {
        ...base,
        showsChildProgress: true,
        ...patch,
        get progress(): RowVoiceInput['progress'] {
          throw new Error('word read optional progress')
        },
      }
      expect(rowVoiceState(input).word).toBeTruthy()
    }
    let reads = 0
    expect(
      rowVoiceState({
        ...base,
        showsChildProgress: true,
        get progress() {
          reads++
          return { done: 2, total: 2 }
        },
      }).word,
    ).toBe('Subtasks done')
    expect(reads).toBeGreaterThan(0)
  })

  it('keeps the word independent of optional detail while the displayed fraction stays live', () => {
    const stamp = '2026-10-31T12:00:00Z'
    const pool = new MobxPool({ selectedIssueId: null, coarseNow: Date.parse(stamp) })
    const issue = (id: string, patch: object = {}) => ({
      kind: 'issue',
      id,
      value: {
        id,
        title: id,
        seq: id.length,
        repoId: 'project',
        repoPath: '/code/project',
        audience: 'human',
        stage: 'in_progress',
        deps: [],
        createdAt: stamp,
        updatedAt: stamp,
        ...patch,
      },
    })
    pool.apply({
      type: 'replace',
      rows: [
        issue('root', { stage: 'review' }),
        issue('child-1', { parentId: 'root' }),
        issue('child-2', { parentId: 'root' }),
      ] as never,
    })
    const row = worklistView(pool).knownRow('root')
    if (!row) throw new Error('Missing fixture root')
    const progress = vi.spyOn(WorklistIssue.prototype, 'progress', 'get')
    const timing = vi.spyOn(WorklistIssue.prototype, 'timing', 'get')
    let word = ''
    const stopWord = autorun(() => {
      word = row.statusWord
    })
    let voice: ReturnType<typeof rowVoice> | undefined
    let stopVoice: (() => void) | undefined
    try {
      expect(word).toBe('Needs you · review')
      expect(progress).not.toHaveBeenCalled()
      expect(timing).not.toHaveBeenCalled()
      stopVoice = autorun(() => {
        voice = row.voice
      })
      expect(voice).toEqual({ tone: 'needs', word, sub: '· 0/2' })
      pool.apply({
        type: 'update',
        rows: [
          issue('child-1', {
            parentId: 'root',
            stage: 'done',
            closedReason: 'done',
            updatedAt: '2026-10-29T12:00:00Z',
          }),
        ] as never,
      })
      expect(word).toBe('Needs you · review')
      expect(voice).toEqual({ tone: 'needs', word, sub: '· 1/2' })
      pool.apply({ type: 'update', rows: [issue('root')] as never })
      expect(word).toBe('In progress')
      pool.apply({
        type: 'update',
        rows: [
          issue('child-2', {
            parentId: 'root',
            stage: 'done',
            closedReason: 'done',
            updatedAt: '2026-10-29T12:00:00Z',
          }),
        ] as never,
      })
      expect(word).toBe('Subtasks done')
      expect(voice).toEqual({ tone: 'settled', word, sub: '2/2' })
    } finally {
      stopWord()
      stopVoice?.()
      progress.mockRestore()
      timing.mockRestore()
      pool.dispose()
    }
  })
})
