/** A plan's verdict on the program's own screen (POD-283), against programs that answer keys the way
 *  Claude 2.1.358, Codex 0.156.1, Antigravity 1.6.7 and OpenCode 2.7.0 were measured to. */
import type { PlanModeChoice, SessionId } from '@podium/model'
import { isTerminalPlanAsk } from '@podium/model/pending-interaction'
import { describe, expect, it } from 'vitest'
import type { PlanScreen, PlanWorkMode } from '../../../agent-state/types.js'
import type { TerminalPlanSpec } from '../../../manifest.js'
import type { PendingInteraction } from '../../interactions.js'
import { planWorkMode, TerminalPlans } from './plan-approval.js'

const S = 'sess-plan' as SessionId
const PLAN = `# Add a.txt\n\n${'1. Create a.txt with the text hi, then check it with cat. '.repeat(3)}`
const NEXT = '\x1b[Z'
const APPROVE = { kind: 'plan-approval', decision: 'approve' }
const reject = (feedback?: string) => ({
  kind: 'plan-approval',
  decision: 'reject',
  ...(feedback ? { feedback } : {}),
})

interface Program {
  screen: PlanScreen | undefined
  /** What the program was told, in order: keys, `paste:…`, `send:…`. */
  log: string[]
  key(key: string): void
  paste(text: string): void
}

/** Claude: a dialog of rows, the last of which takes words. */
function claude(rows: PlanWorkMode[] = ['auto', 'ask']): Program {
  const dialog = (selected = false, text = ''): PlanScreen => ({
    planning: true,
    dialog: {
      approve: rows.map((mode, at) => ({ key: String(at + 1), mode })),
      revise: { key: String(rows.length + 1), takesText: true, selected, text },
    },
  })
  const program: Program = {
    screen: dialog(),
    log: [],
    key(key) {
      const revise = program.screen?.dialog?.revise
      if (!revise) return
      if (key === revise.key) program.screen = dialog(true)
      else if (key === '\r' && revise.text) program.screen = { planning: true }
      else if (rows[Number(key) - 1]) program.screen = { planning: false }
    },
    paste(text) {
      if (program.screen?.dialog?.revise?.selected) program.screen = dialog(true, text)
    },
  }
  return program
}

/** Codex: a dialog once the turn ended; "No" leaves the composer in plan mode. */
function codex(): Program {
  const program: Program = {
    screen: {
      planning: true,
      dialog: {
        approve: [{ key: '1', mode: 'ask' }],
        revise: { key: '3', takesText: false, selected: false, text: '' },
      },
    },
    log: [],
    key(key) {
      if (key === '1') program.screen = { planning: false }
      if (key === '3') program.screen = { planning: true }
    },
    paste() {},
  }
  return program
}

/** A program that asks nothing and changes its mode by a key. */
function cycling(modes: PlanScreen[]): Program {
  let at = 0
  const program: Program = {
    screen: modes[0],
    log: [],
    key(key) {
      if (key === NEXT) program.screen = modes[++at % modes.length]
    },
    paste() {},
  }
  return program
}
const antigravity = () =>
  cycling([
    { planning: true, nextModeKey: NEXT },
    { planning: false, mode: 'ask', nextModeKey: NEXT },
    { planning: false, mode: 'edits', nextModeKey: NEXT },
    { planning: false, mode: 'other', nextModeKey: NEXT },
  ])
const opencode = () =>
  cycling([
    { planning: true, nextModeKey: NEXT },
    { planning: false, mode: 'other', nextModeKey: NEXT },
    { planning: false, nextModeKey: NEXT },
  ])

function world(
  ready: TerminalPlanSpec['ready'],
  program: Program,
  options: {
    mode?: string
    plan?: 'review' | 'auto'
    words?: string
    marked?: string
    adopted?: boolean
  } = {},
) {
  let clock = 1_000
  let choice: PlanModeChoice | undefined
  const raised: PendingInteraction[] = []
  const settled: { id: string; by: string }[] = []
  const state = { alive: true, idle: true, words: options.words ?? PLAN, sendFails: false }
  const plans = new TerminalPlans({
    sessionId: S,
    spec: {
      ready,
      ...(ready === 'hook' ? { fromHook: (p: unknown) => (p as { plan?: string }).plan } : {}),
    },
    port: {
      planMode: () => choice,
      setPlanMode: (_id, next) => {
        choice = next
      },
    },
    alive: () => state.alive,
    idle: () => state.idle,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms
      await new Promise((resolve) => setImmediate(resolve))
    },
    readScreen: async () => program.screen,
    write: (keys) => {
      program.log.push(keys)
      program.key(keys)
    },
    paste: (text) => {
      program.log.push(`paste:${text}`)
      program.paste(text)
    },
    written: async () => ({ words: state.words, plan: options.marked }),
    send: async (text) => {
      if (state.sendFails) throw new Error('not running')
      program.log.push(`send:${text}`)
    },
    raise: (interaction) => raised.push(interaction),
    settle: (id, by) => settled.push({ id, by }),
  })
  if (!options.adopted) plans.launched(options.mode ?? 'supervised', options.plan ?? 'review')
  else if (options.plan) choice = options.plan
  /** Every wait of the module is virtual; let them all run out. */
  const quiet = async () => {
    for (let turn = 0; turn < 120; turn++) await new Promise((resolve) => setImmediate(resolve))
  }
  const ask = async () => {
    await quiet()
    const last = raised.at(-1)
    if (!last) throw new Error('no plan was raised')
    return last
  }
  return { plans, program, raised, settled, state, quiet, ask, choice: () => choice }
}

describe('a plan a dialog asks about (Claude)', () => {
  it('raises the whole plan of the hook as an ask Podium can answer', async () => {
    const w = world('hook', claude())
    w.plans.onHook({ plan: PLAN })
    const ask = await w.ask()
    expect(ask).toMatchObject({
      kind: 'plan-approval',
      answerable: 'structured',
      source: 'protocol',
      payload: { plan: PLAN, autoAcceptOffered: false },
    })
    expect(isTerminalPlanAsk(ask.id)).toBe(true)
    expect(w.plans.owns(ask.id)).toBe(true)
    expect(w.program.log).toEqual([])
  })

  it.each([
    ['supervised', ['auto', 'ask'], '2'],
    ['autonomous', ['auto', 'ask'], '1'],
    ['autonomous', ['edits', 'ask'], '1'],
    ['autonomous', ['ask'], '1'],
    ['supervised', ['edits', 'auto', 'ask'], '3'],
  ] as const)('an approval in a %s session offered %j presses %s', async (mode, rows, key) => {
    const w = world('hook', claude([...rows]), { mode })
    w.plans.onHook({ plan: PLAN })
    const { id } = await w.ask()
    expect(await w.plans.answer(id, APPROVE, 'human')).toEqual({ ok: true })
    expect(w.program.log).toEqual([key])
    expect(w.settled).toEqual([{ id, by: 'human' }])
    expect(w.choice()).toBe('off')
  })

  it('never starts a supervised session in a mode that asks less', async () => {
    const w = world('hook', claude(['auto']))
    w.plans.onHook({ plan: PLAN })
    const { id } = await w.ask()
    expect(await w.plans.answer(id, APPROVE, 'human')).toMatchObject({
      ok: false,
      reason: 'delivery-failed',
    })
    expect(w.program.log).toEqual([])
    expect(w.plans.owns(id)).toBe(true)
  })

  it('offers to accept all edits only where the program does', async () => {
    const w = world('hook', claude(['edits', 'ask']))
    w.plans.onHook({ plan: PLAN })
    const ask = await w.ask()
    expect(ask.payload).toMatchObject({ autoAcceptOffered: true })
    await w.plans.answer(ask.id, { ...APPROVE, autoAcceptEdits: true }, 'human')
    expect(w.program.log).toEqual(['1'])
  })

  it('types the reason into the dialog and keeps planning', async () => {
    const w = world('hook', claude())
    w.plans.onHook({ plan: PLAN })
    const { id } = await w.ask()
    expect(await w.plans.answer(id, reject('Call it d.txt\nand test it'), 'agent')).toEqual({
      ok: true,
    })
    expect(w.program.log).toEqual(['3', 'paste:Call it d.txt\nand test it', '\r'])
    expect(w.settled).toEqual([{ id, by: 'agent' }])
    expect(w.choice()).toBe('review')
  })

  it('sends a plan back without words in words Claude understands', async () => {
    const w = world('hook', claude())
    w.plans.onHook({ plan: PLAN })
    const { id } = await w.ask()
    expect(await w.plans.answer(id, reject(), 'human')).toEqual({ ok: true })
    expect(w.program.log[1]).toBe('paste:The user does not want to start yet. Keep planning.')
  })

  it('leaves the words somebody types in the terminal alone', async () => {
    const program = claude()
    const w = world('hook', program)
    w.plans.onHook({ plan: PLAN })
    const { id } = await w.ask()
    program.key('3')
    program.paste('my own words')
    expect(await w.plans.answer(id, reject('other words'), 'human')).toMatchObject({
      reason: 'delivery-failed',
    })
    expect(program.log).toEqual([])
  })

  it('a program that ignores the key keeps the ask open', async () => {
    const program = claude()
    program.key = () => {}
    const w = world('hook', program)
    w.plans.onHook({ plan: PLAN })
    const { id } = await w.ask()
    expect(await w.plans.answer(id, APPROVE, 'human')).toMatchObject({ reason: 'delivery-failed' })
    expect(w.settled).toEqual([])
    expect(w.plans.owns(id)).toBe(true)
    expect(w.choice()).toBe('review')
  })

  it('closes when a person answers in the terminal', async () => {
    const program = claude()
    const w = world('hook', program)
    w.plans.onHook({ plan: PLAN })
    const { id } = await w.ask()
    w.plans.screenChanged()
    await w.quiet()
    expect(w.settled).toEqual([])
    program.key('2')
    w.plans.screenChanged()
    await w.quiet()
    expect(w.settled).toEqual([{ id, by: 'human' }])
    expect(w.choice()).toBe('off')
  })

  it('an answer after the terminal took one says so, and presses nothing', async () => {
    const program = claude()
    const w = world('hook', program)
    w.plans.onHook({ plan: PLAN })
    const { id } = await w.ask()
    program.screen = { planning: true }
    expect(await w.plans.answer(id, APPROVE, 'human')).toEqual({
      ok: false,
      reason: 'already-answered',
    })
    expect(program.log).toEqual([])
    expect(w.settled).toEqual([{ id, by: 'human' }])
  })

  it('a new plan takes the last one’s place, whose card answers nothing any more', async () => {
    const w = world('hook', claude())
    w.plans.onHook({ plan: PLAN })
    const first = await w.ask()
    w.plans.onHook({ plan: `${PLAN} again` })
    const second = await w.ask()
    expect(second.id).not.toBe(first.id)
    expect(w.settled).toEqual([{ id: first.id, by: 'human' }])
    expect(await w.plans.answer(first.id, APPROVE, 'human')).toMatchObject({ reason: 'expired' })
    expect(w.program.log).toEqual([])
  })

  it('raises nothing where the screen cannot be read', async () => {
    const program = claude()
    program.screen = undefined
    const w = world('hook', program)
    w.plans.onHook({ plan: PLAN })
    await w.quiet()
    expect(w.raised).toEqual([])
  })

  it('"Plan, then build" approves it in the session’s own mode, and asks nobody', async () => {
    const w = world('hook', claude(), { plan: 'auto', mode: 'autonomous' })
    w.plans.onHook({ plan: PLAN })
    await w.quiet()
    expect(w.raised).toEqual([])
    expect(w.program.log).toEqual(['1'])
    expect(w.choice()).toBe('off')
  })

  it('"Plan, then build" falls back to asking when the program does not take it', async () => {
    const program = claude()
    program.key = () => {}
    const w = world('hook', program, { plan: 'auto' })
    w.plans.onHook({ plan: PLAN })
    expect((await w.ask()).payload).toMatchObject({ plan: PLAN })
  })

  it('a person who left plan mode in the terminal is asked about a later plan', async () => {
    const program = claude()
    const w = world('hook', program, { plan: 'auto' })
    program.screen = { planning: true }
    w.plans.turnEnded()
    await w.quiet()
    expect(w.choice()).toBe('auto')
    program.screen = { planning: false }
    w.plans.turnEnded()
    await w.quiet()
    expect(w.choice()).toBe('off')
  })

  it('a restarted daemon still answers the card of before', async () => {
    const w = world('hook', claude(), { adopted: true })
    w.plans.adopted()
    await w.quiet()
    expect(w.raised).toEqual([])
    expect(await w.plans.answer('terminal-plan:before', APPROVE, 'human')).toEqual({ ok: true })
    expect(w.program.log).toEqual(['2'])
  })

  it('a restarted daemon approves the plan nobody waits for', async () => {
    const w = world('hook', claude(), { adopted: true, plan: 'auto' })
    w.plans.adopted()
    await w.quiet()
    expect(w.program.log).toEqual(['2'])
  })
})

describe('a dialog after the planning turn (Codex)', () => {
  const marked = `Here it is.\n<proposed_plan>\n# Add a.txt\n</proposed_plan>`

  it('raises the plan the turn wrote, and approves it', async () => {
    const w = world('dialog', codex(), { words: marked })
    w.plans.turnEnded()
    const ask = await w.ask()
    expect(ask.payload).toMatchObject({ plan: '# Add a.txt' })
    expect(await w.plans.answer(ask.id, APPROVE, 'human')).toEqual({ ok: true })
    expect(w.program.log).toEqual(['1'])
  })

  it('stays in plan mode and sends the words as a message', async () => {
    const w = world('dialog', codex(), { words: marked })
    w.plans.turnEnded()
    const { id } = await w.ask()
    expect(await w.plans.answer(id, reject('Use b.txt'), 'human')).toEqual({ ok: true })
    expect(w.program.log).toEqual(['3', 'send:Use b.txt'])
  })

  it('words that did not go out can be sent again', async () => {
    const w = world('dialog', codex(), { words: marked })
    w.plans.turnEnded()
    const { id } = await w.ask()
    w.state.sendFails = true
    expect(await w.plans.answer(id, reject('Use b.txt'), 'human')).toMatchObject({
      reason: 'delivery-failed',
    })
    w.plans.screenChanged()
    await w.quiet()
    w.state.sendFails = false
    expect(await w.plans.answer(id, reject('Use b.txt'), 'human')).toEqual({ ok: true })
    expect(w.program.log).toEqual(['3', 'send:Use b.txt'])
  })

  it('a planning turn that ends without the dialog is no plan', async () => {
    const program = codex()
    program.screen = { planning: true }
    const w = world('dialog', program, { words: PLAN })
    w.plans.turnEnded()
    await w.quiet()
    expect(w.raised).toEqual([])
  })
})

describe('a program that asks nothing (Antigravity, OpenCode)', () => {
  it.each([
    ['supervised', antigravity, 1],
    ['autonomous', antigravity, 6],
    ['supervised', opencode, 2],
  ] as const)('%s: leaves plan mode by its key and starts the work', async (mode, make, steps) => {
    const w = world('turn-end', make(), { mode })
    w.plans.turnEnded()
    const { id } = await w.ask()
    expect(await w.plans.answer(id, APPROVE, 'human')).toEqual({ ok: true })
    expect(w.program.log).toEqual([...Array(steps).fill(NEXT), 'send:Implement the plan.'])
    expect(w.program.screen).toMatchObject({ planning: false })
    expect(w.program.screen?.mode).not.toBe('other')
    expect(w.choice()).toBe('off')
  })

  it('sends the words back while it goes on planning', async () => {
    const w = world('turn-end', antigravity())
    w.plans.turnEnded()
    const { id } = await w.ask()
    expect(await w.plans.answer(id, reject('Use b.txt'), 'human')).toEqual({ ok: true })
    expect(w.program.log).toEqual(['send:Use b.txt'])
    expect(w.choice()).toBe('review')
  })

  it('a start that fails keeps the ask, and works the second time', async () => {
    const w = world('turn-end', antigravity())
    w.plans.turnEnded()
    const { id } = await w.ask()
    w.state.sendFails = true
    expect(await w.plans.answer(id, APPROVE, 'human')).toMatchObject({ reason: 'delivery-failed' })
    w.plans.screenChanged()
    await w.quiet()
    expect(w.plans.owns(id)).toBe(true)
    w.state.sendFails = false
    expect(await w.plans.answer(id, APPROVE, 'human')).toEqual({ ok: true })
    expect(w.program.log).toEqual([NEXT, 'send:Implement the plan.'])
  })

  it('takes neither a question nor a short reply for a plan, nor a turn that did not plan', async () => {
    for (const words of [`${PLAN}\nShall I use b.txt?`, 'Done.']) {
      const w = world('turn-end', antigravity(), { words })
      w.plans.turnEnded()
      await w.quiet()
      expect(w.raised).toEqual([])
    }
    const program = antigravity()
    program.key(NEXT)
    const w = world('turn-end', program)
    w.plans.turnEnded()
    await w.quiet()
    expect(w.raised).toEqual([])
  })

  it('takes what the program marks as a plan for one, whatever it asks after it', async () => {
    const w = world('turn-end', antigravity(), { marked: '# Short', words: 'Is that right?' })
    w.plans.turnEnded()
    expect((await w.ask()).payload).toMatchObject({ plan: '# Short' })
  })

  it('the next turn ends the wait', async () => {
    const w = world('turn-end', antigravity())
    w.plans.turnEnded()
    const { id } = await w.ask()
    w.plans.turnStarted()
    expect(w.settled).toEqual([{ id, by: 'human' }])
    expect(await w.plans.answer(id, APPROVE, 'human')).toMatchObject({ reason: 'expired' })
  })

  it('"Plan, then build" starts the work by itself', async () => {
    const w = world('turn-end', opencode(), { plan: 'auto' })
    w.plans.turnEnded()
    await w.quiet()
    expect(w.raised).toEqual([])
    expect(w.program.log.at(-1)).toBe('send:Implement the plan.')
  })

  it('a restarted daemon raises the plan of an idle session again', async () => {
    const idle = world('turn-end', antigravity(), { adopted: true })
    idle.plans.adopted()
    expect((await idle.ask()).payload).toMatchObject({ plan: PLAN })
    const busy = world('turn-end', antigravity(), { adopted: true })
    busy.state.idle = false
    busy.plans.adopted()
    await busy.quiet()
    expect(busy.raised).toEqual([])
  })
})

it('reads the work mode from the posture, and asks where it says nothing', () => {
  expect(planWorkMode('autonomous')).toBe('auto')
  expect(planWorkMode('supervised')).toBe('ask')
  expect(planWorkMode({ native: 'acceptEdits' })).toBe('edits')
  expect(planWorkMode({ native: 'accept-edits' })).toBe('edits')
  expect(planWorkMode({ native: 'bypassPermissions' })).toBe('auto')
  expect(planWorkMode({ native: 'default' })).toBe('ask')
  expect(planWorkMode(undefined)).toBe('ask')
})
