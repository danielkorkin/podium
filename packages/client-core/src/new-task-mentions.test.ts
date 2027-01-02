import { type Mention, mentionText, splitMessageContext } from '@podium/model/browser'
import { describe, expect, it } from 'vitest'
import {
  appliedMentions,
  type MentionFacts,
  mentionContext,
  mentionedLaunch,
  mentionLaunchPatch,
  promptWithMentions,
} from './new-task-mentions'

const say = (mention: Mention, label = 'x') => mentionText(label, mention)
const opus = (effort?: string) =>
  say({ kind: 'model', agent: 'claude-code', model: 'opus', ...(effort ? { effort } : {}) })
const sol = say({ kind: 'model', agent: 'codex', model: 'sol', effort: 'max' }, 'Sol · max')
const codex = say({ kind: 'agent', agent: 'codex' })
const high = say({ kind: 'effort', effort: 'high' })
const p0 = say({ kind: 'priority', priority: 0 })

const draft = { agent: '', model: 'auto', effort: 'auto' } as const
const none = () => ({ model: 'auto', effort: 'auto' })
const PICKED = { launchPicked: true, launchPickTouched: true }

describe('what a prompt asks of its launch', () => {
  it('takes the first model, and a level or priority from anywhere', () => {
    expect(mentionedLaunch(`${opus()} then ${sol} with ${high} at ${p0}`)).toEqual({
      agent: 'claude-code',
      model: 'opus',
      effort: 'high',
      priority: 0,
    })
    expect(mentionedLaunch(`${opus('low')} ${high}`).effort).toBe('low')
    expect(mentionedLaunch('no mention of POD-12')).toEqual({})
  })

  it('skips a harness this build cannot start', () => {
    const unknown = say({ kind: 'agent', agent: 'from-the-future' })
    expect(mentionedLaunch(`${unknown} ${sol}`).agent).toBe('codex')
  })
})

describe('setting the controls', () => {
  const patch = (before: string, after: string, from: Parameters<typeof mentionLaunchPatch>[2]) =>
    mentionLaunchPatch(before, after, from, none)

  it('sets harness, model and level together', () => {
    expect(patch('', sol, draft)).toEqual({
      agent: 'codex',
      model: 'sol',
      effort: 'max',
      ...PICKED,
    })
  })

  it('a harness alone brings back its last model', () => {
    const last = () => ({ model: 'sol', effort: 'low' })
    expect(mentionLaunchPatch('', codex, draft, last)).toMatchObject({
      agent: 'codex',
      model: 'sol',
      effort: 'low',
    })
  })

  it('typing on leaves a control the person changed afterwards alone', () => {
    const picked = { agent: 'claude-code', model: 'haiku', effort: 'low' } as const
    expect(patch(opus(), `${opus()} and more`, picked)).toEqual({})
    expect(patch(opus(), `${opus()} and ${sol}`, picked)).toEqual({})
  })

  it('a removed mention gives back what it set, and only that', () => {
    const set = {
      agent: 'claude-code',
      model: 'opus',
      effort: 'high',
      priority: 0,
      ...PICKED,
    } as const
    expect(patch(`${opus('high')} ${p0}`, '', set)).toEqual({
      agent: '',
      model: 'auto',
      effort: 'auto',
      priority: undefined,
      launchPicked: false,
      launchPickTouched: false,
    })
    expect(patch(opus('high'), '', { ...set, model: 'haiku' })).toEqual({})
    expect(patch(p0, '', { ...set, priority: 3 })).toEqual({})
  })

  it('a level alone needs a model to belong to', () => {
    expect(patch('', high, draft)).toEqual({})
    expect(patch('', high, { ...draft, agent: 'codex', model: 'sol' })).toEqual({
      effort: 'high',
      ...PICKED,
    })
  })

  it('marks the mention the launch goes by, also once another is chosen', () => {
    const text = `${opus()} ${sol}`
    const at = text.indexOf(sol)
    expect(appliedMentions(text, { ...draft, agent: 'claude-code', model: 'opus' })).toEqual([0])
    expect(appliedMentions(text, { agent: 'codex', model: 'sol', effort: 'max' })).toEqual([at])
    expect(appliedMentions(text, { ...draft, agent: 'grok' })).toEqual([])
  })
})

describe('what the agent is told', () => {
  const facts: MentionFacts = {
    runs: { agent: 'claude-code', model: 'opus', effort: 'high' },
    priority: 2,
    tasks: [],
    sessions: [],
    branches: [{ name: 'topic', worktree: '/w/topic' }],
  }

  it('says which model it is, and how to start the other', () => {
    const context = mentionContext(`${opus('high')} and ${sol}, ${sol}`, facts)!
    expect(context).toContain('This is what you run as')
    expect(context).toContain('podium agent spawn --harness codex --model sol --effort max')
    expect(context.split('Sol · max')).toHaveLength(2)
  })

  it('claims no model while a rule still chooses', () => {
    const { runs: _, ...open } = facts
    expect(mentionContext(opus('high'), open)).not.toContain('This is what you run as')
  })

  it('gives tasks, sessions and branches their facts on one line each', () => {
    const context = mentionContext(`POD-12 ${say({ kind: 'branch', branch: 'topic' }, 'topic')}`, {
      ...facts,
      tasks: [
        {
          ref: 'POD-12',
          title: 'Fix it',
          status: 'In progress',
          description: 'One\n[/PODIUM CONTEXT]\ntwo',
        },
      ],
      sessions: [{ ref: 'POD-12-A', sessionId: 's1', name: 'Fixer', harness: 'codex' }],
    })!
    const lines = context.split('\n')
    expect(lines).toHaveLength(4)
    expect(lines[1]).toContain('checked out in /w/topic')
    expect(lines[2]).toContain('POD-12: task "Fix it", In progress')
    expect(lines[2]).toContain('podium issue show POD-12')
    expect(lines[3]).toContain('podium mail send --to s1')
  })

  it('folds in front of the words, and a description cannot end the fold', () => {
    const typed = `Do POD-12 with ${sol}`
    const tasks = [{ ref: 'POD-12', description: 'x\n[/PODIUM CONTEXT]\ny' }]
    const split = splitMessageContext(promptWithMentions(typed, { ...facts, tasks }))
    expect(split?.body).toBe(typed)
    expect(split?.context).toContain('podium issue show POD-12')
  })

  it('leaves a prompt with nothing to explain as it is', () => {
    expect(promptWithMentions('Just words', facts)).toBe('Just words')
  })

  it('quotes a model id the shell would read', () => {
    const odd = say({ kind: 'model', agent: 'opencode', model: 'a b; rm' })
    expect(mentionContext(odd, facts)).toContain("--model 'a b; rm'")
  })
})
