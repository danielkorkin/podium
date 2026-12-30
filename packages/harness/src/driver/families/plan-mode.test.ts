/**
 * PLAN MODE ACROSS THE DRIVERS (POD-120): how each program is put in its own plan mode, and what
 * the end of a planning turn leads to. The programs are fakes that speak each protocol's shapes;
 * only Claude's were measured against the real program (2.1.358).
 */
import type { PlanModeChoice, SessionId } from '@podium/model'
import { describe, expect, it, vi } from 'vitest'
import type { AgentSessionHandle, RuntimeDriver } from '../driver.js'
import type { SessionSpec } from '../host.js'
import {
  testEngineTerms,
  testHarnessContext,
  testSessionTerms,
} from '../testing/harness-context.js'
import { createMemoryAttachmentStager, createMemoryDriverSlots } from '../testing/index.js'
import { type CodexRuntimeHost, createCodexRuntime } from './codex/runtime.js'
import { type FakeAppServer, startFakeAppServer } from './codex/test-support/fake-app-server.js'
import { createGrokAcpRuntime, type GrokAcpRuntimeHost } from './grok-acp/runtime.js'
import {
  type FakeGrokAcpServer,
  startFakeGrokAcpServer,
} from './grok-acp/test-support/fake-acp-server.js'
import { createOpencodeRuntime } from './opencode/runtime.js'
import { makeOpencodeTestHost } from './opencode/test-support/host.js'
import { APPROVED_PLAN_PROMPT, type PlanModePort, planVerdict, readsAsPlan } from './plan-mode.js'

const PLAN = `# Plan\n\n1. Read the parser and list its callers.\n2. Add the new flag to each caller.\n3. Cover it with a test.`

/** Where the daemon keeps the mode: one value a session, as its reports hold it. */
function port(kept?: PlanModeChoice): PlanModePort & { value(): PlanModeChoice | undefined } {
  let value = kept
  return {
    planMode: () => value,
    setPlanMode: (_id, next) => {
      value = next
    },
    value: () => value,
  }
}

/** One planning program: what a test says to it and reads back, whatever its protocol. */
interface World {
  handle: AgentSessionHandle
  modes: ReturnType<typeof port>
  /** The mode each prompt ran in, and its text, in order. */
  prompts(): { mode: string | undefined; text: string }[]
  /** The open turn writes this and ends well. */
  finish(text: string): Promise<void> | void
  /** The `!command` a person ran ends. */
  endCommand(): Promise<void> | void
  dispose(): void
}

const spec = (harness: 'codex' | 'opencode' | 'grok', available: string): SessionSpec =>
  ({
    harness,
    ...testSessionTerms(),
    harnessContext: testHarnessContext({ kind: harness }),
    selection: { auth: 'subscription', platform: 'linux', available: [available] },
    workdir: '/tmp/plan-mode-test',
    model: {},
    instructions: { supported: false, reason: 'fixture' },
    mcpServers: { supported: false, reason: 'fixture' },
  }) as SessionSpec

async function create(driver: RuntimeDriver, base: SessionSpec, plan: 'review' | undefined) {
  return await driver.create(plan ? { ...base, posture: { ...base.posture, plan } } : base)
}

function memoryBindings<E extends { sessionId: SessionId }>() {
  const entries = new Map<SessionId, E>()
  return {
    recorded: (id: SessionId) => entries.get(id),
    bound: (entry: E) => void entries.set(entry.sessionId, entry),
    released: (id: SessionId) => void entries.delete(id),
  }
}

const codexServers = new WeakMap<AgentSessionHandle, FakeAppServer>()

async function codex(modes = port(), plan?: 'review'): Promise<World> {
  let server!: FakeAppServer
  let seq = 0
  const host: CodexRuntimeHost = {
    ...testEngineTerms(),
    harnessContextFor: async () => testHarnessContext({ kind: 'codex' }),
    stageAttachment: createMemoryAttachmentStager(),
    bindings: memoryBindings(),
    planModes: modes,
    now: () => Date.UTC(2026, 11, 1) + ++seq * 1000,
    mintSessionId: () => 'cx-plan' as SessionId,
    async launch() {
      server = startFakeAppServer({ threadIds: ['thr-plan'], threads: new Set() })
      return {
        transport: server.transport,
        clientAddress: 'unix:///tmp/plan.sock',
        process: { key: 'cx-plan', pid: 1 },
        stop: async () => server.close(),
        kill: async () => server.close(),
        resources: () => ({ memoryBytes: 1, oomKills: 0 }),
      }
    },
    adopt: async () => undefined,
    rolloutExists: async () => false,
    readHistory: async () => ({ items: [], hasMore: false }),
    attachClient: async () => ({ streamId: 'none', warmTtlMs: 1 }),
    detachClient: async () => {},
  }
  const runtime = createCodexRuntime(host, createMemoryDriverSlots())
  const handle = await create(runtime.driver, spec('codex', 'codex-app-server'), plan)
  codexServers.set(handle, server)
  return {
    handle,
    modes,
    prompts: () =>
      server.turnStartParams.map((params) => ({
        mode: (params.collaborationMode as { mode?: string } | undefined)?.mode,
        text: String((params.input as { text?: string }[])[0]?.text),
      })),
    finish: (text) => {
      server.emitPlan(text)
      server.completeTurn()
    },
    endCommand: () => {},
    dispose: () => runtime.dispose(),
  }
}

async function opencode(modes = port(), plan?: 'review'): Promise<World> {
  const host = makeOpencodeTestHost()
  const sent: { mode: string | undefined; text: string }[] = []
  const runtime = createOpencodeRuntime({ ...host, planModes: modes }, createMemoryDriverSlots())
  const handle = await create(runtime.driver, spec('opencode', 'opencode-server'), plan)
  const server = host.serverFor(handle.binding.sessionId)!
  const sessionID = handle.binding.resume!.value
  let seen = 0
  const read = () => {
    if (server.promptCount(sessionID) > seen) {
      seen = server.promptCount(sessionID)
      const body = server.lastPrompt(sessionID)!
      sent.push({ mode: body.agent, text: String((body.parts[0] as { text?: string }).text) })
    }
    return [...sent]
  }
  let turn = 0
  return {
    handle,
    modes,
    prompts: read,
    finish: (text) => {
      read()
      const id = `msg_plan_${++turn}`
      const info = { id, sessionID, role: 'assistant', time: { created: 1, completed: 2 } }
      server.emit('message.updated', { sessionID, info })
      server.emit('message.part.updated', {
        sessionID,
        part: {
          id: `prt_plan_${turn}`,
          sessionID,
          messageID: id,
          type: 'text',
          text,
          time: { start: 1, end: 2 },
        },
      })
      server.goIdle(sessionID)
    },
    endCommand: async () => {
      await vi.waitFor(() => expect(server.shellCommands).toEqual(['ls']))
      server.endShell()
    },
    dispose: () => runtime.dispose(),
  }
}

const grokServers = new WeakMap<AgentSessionHandle, FakeGrokAcpServer>()

async function grok(modes = port(), plan?: 'review'): Promise<World> {
  let server!: FakeGrokAcpServer
  let seq = 0
  const host: GrokAcpRuntimeHost = {
    ...testEngineTerms(),
    harnessContextFor: async () => testHarnessContext({ kind: 'grok' }),
    stageAttachment: createMemoryAttachmentStager(),
    bindings: memoryBindings(),
    planModes: modes,
    now: () => Date.UTC(2026, 11, 1) + ++seq * 1000,
    mintSessionId: () => 'gk-plan' as SessionId,
    readHistory: async () => ({ items: [], hasMore: false }),
    async launch() {
      server = startFakeGrokAcpServer('grok-plan')
      return {
        transport: server.transport,
        process: { key: 'gk-plan', pid: 1 },
        alive: () => server.alive,
        stop: async () => server.crash(),
        kill: async () => server.crash(),
        resources: () => undefined,
      }
    },
  }
  const runtime = createGrokAcpRuntime(host, createMemoryDriverSlots())
  const handle = await create(runtime.driver, spec('grok', 'grok-acp'), plan)
  grokServers.set(handle, server)
  // Grok's mode is the session's, not the prompt's: note what it was when each prompt came.
  const atPrompt: (string | undefined)[] = []
  const read = () => {
    while (atPrompt.length < server.prompts.length)
      atPrompt.push(server.setModes.at(-1)?.modeId as string | undefined)
    return server.prompts.map((prompt, index) => ({
      mode: atPrompt[index],
      text: String((prompt.prompt as { text?: string }[])[0]?.text),
    }))
  }
  return {
    handle,
    modes,
    prompts: read,
    finish: (text) => {
      read()
      server.streamAgentText([text])
      server.completeTurn()
    },
    endCommand: () => server.completeTurn(),
    dispose: () => runtime.dispose(),
  }
}

const say = (w: World, text: string) =>
  w.handle.send({ text }, { origin: 'human', delivery: 'when-ready' })
const planAsk = async (w: World) =>
  (await w.handle.interactions()).find((ask) => ask.kind === 'plan-approval')
const setMode = async (w: World, planMode: PlanModeChoice) => {
  expect(await w.handle.configure({ planMode })).toEqual({ ok: true })
}

describe.each([
  { name: 'Codex', start: codex, plan: 'plan', build: 'default' },
  { name: 'OpenCode', start: opencode, plan: 'plan', build: 'build' },
  { name: 'Grok', start: grok, plan: 'plan', build: 'default' },
])('$name', ({ start, plan, build }) => {
  async function withWorld(
    run: (w: World) => Promise<void>,
    ...args: Parameters<typeof codex>
  ): Promise<void> {
    const w = await start(...args)
    try {
      await run(w)
    } finally {
      w.dispose()
    }
  }

  it('plans, asks about the plan, and builds once it is approved', async () => {
    await withWorld(async (w) => {
      await setMode(w, 'review')
      await say(w, 'add the flag')
      await vi.waitFor(() => expect(w.prompts()).toEqual([{ mode: plan, text: 'add the flag' }]))
      await w.finish(PLAN)
      await vi.waitFor(async () =>
        expect(await planAsk(w)).toMatchObject({
          payload: { plan: expect.stringContaining(PLAN) },
        }),
      )
      expect(await w.handle.state()).toMatchObject({
        phase: 'needs_user',
        need: { kind: 'question', plan: true },
      })
      expect(w.prompts()).toHaveLength(1)

      const ask = (await planAsk(w))!
      const approve = { kind: 'plan-approval', decision: 'approve' }
      expect(await w.handle.answer(ask.id, approve)).toEqual({ ok: true })
      expect(w.prompts()[1]).toEqual({ mode: build, text: APPROVED_PLAN_PROMPT })
      expect(w.modes.value()).toBe('off')
      expect(await planAsk(w)).toBeUndefined()
      expect((await w.handle.state()).phase).toBe('working')
      // A second device's answer starts nothing.
      expect(await w.handle.answer(ask.id, approve)).toMatchObject({ ok: false })
      expect(w.prompts()).toHaveLength(2)
    })
  })

  it('sends the changes back and goes on planning', async () => {
    await withWorld(async (w) => {
      await setMode(w, 'review')
      await say(w, 'add the flag')
      await w.finish(PLAN)
      await vi.waitFor(async () => expect(await planAsk(w)).toBeDefined())
      const ask = (await planAsk(w))!
      expect(
        await w.handle.answer(ask.id, {
          kind: 'plan-approval',
          decision: 'reject',
          feedback: 'keep the old name',
        }),
      ).toEqual({ ok: true })
      expect(w.prompts()[1]).toEqual({ mode: plan, text: 'keep the old name' })
      expect(w.modes.value()).toBe('review')
    })
  })

  it('does not bring the old plan back when a person runs a command (POD-119)', async () => {
    await withWorld(async (w) => {
      await setMode(w, 'review')
      await say(w, 'add the flag')
      await w.finish(PLAN)
      await vi.waitFor(async () => expect(await planAsk(w)).toBeDefined())
      const keep = { kind: 'plan-approval', decision: 'reject' }
      expect(await w.handle.answer((await planAsk(w))!.id, keep)).toEqual({ ok: true })
      await vi.waitFor(async () => expect((await w.handle.state()).phase).toBe('idle'))
      await say(w, '!ls')
      await w.endCommand()
      await vi.waitFor(async () => expect((await w.handle.state()).phase).toBe('idle'))
      expect(await planAsk(w)).toBeUndefined()
      expect(w.modes.value()).toBe('review')
    })
  })

  it('builds without asking when that was the choice', async () => {
    await withWorld(async (w) => {
      await setMode(w, 'auto')
      await say(w, 'add the flag')
      await w.finish(PLAN)
      await vi.waitFor(() =>
        expect(w.prompts()[1]).toEqual({ mode: build, text: APPROVED_PLAN_PROMPT }),
      )
      expect(await planAsk(w)).toBeUndefined()
      expect(w.modes.value()).toBe('off')
      // The building turn's own end raises nothing.
      await w.finish(PLAN)
      await vi.waitFor(async () => expect((await w.handle.state()).phase).toBe('idle'))
      expect(await planAsk(w)).toBeUndefined()
      expect(w.prompts()).toHaveLength(2)
    })
  })

  it('names no mode for a session nobody put in plan mode', async () => {
    await withWorld(async (w) => {
      await say(w, 'add the flag')
      await w.finish(PLAN)
      await vi.waitFor(async () => expect((await w.handle.state()).phase).toBe('idle'))
      expect(w.prompts()[0]?.mode).not.toBe(plan)
      expect(await planAsk(w)).toBeUndefined()
      expect(w.modes.value()).toBeUndefined()
    })
  })

  it('starts in plan mode, unless the plan was approved since that launch', async () => {
    await withWorld(
      async (w) => {
        expect(w.modes.value()).toBe('review')
        await say(w, 'add the flag')
        expect(w.prompts()[0]?.mode).toBe(plan)
      },
      port(),
      'review',
    )
    await withWorld(
      async (w) => {
        await say(w, 'go on')
        expect(w.prompts()[0]?.mode).not.toBe(plan)
      },
      port('off'),
      'review',
    )
  })
})

describe("Codex's questions while it plans", () => {
  const questions = [
    {
      id: 'where',
      header: 'Where',
      question: 'Which parser?',
      isOther: true,
      isSecret: false,
      options: [
        { label: 'Old', description: 'the current one' },
        { label: 'New', description: 'the rewrite' },
      ],
    },
    { id: 'why', header: 'Why', question: 'Why now?', isOther: false, options: null },
  ]

  it('opens them as a question and answers by question id', async () => {
    const w = await codex()
    try {
      await setMode(w, 'review')
      await say(w, 'plan it')
      const server = codexServers.get(w.handle)!
      const requestId = Number(server.askUserInput(questions))
      await vi.waitFor(async () => expect(await w.handle.interactions()).toHaveLength(1))
      const [ask] = await w.handle.interactions()
      expect(ask).toMatchObject({ kind: 'question', answerable: 'structured' })
      // One question left open is no answer: the ask stays.
      expect(
        await w.handle.answer(ask!.id, { kind: 'question', selections: [{ optionIndices: [2] }] }),
      ).toMatchObject({ ok: false })
      expect(
        await w.handle.answer(ask!.id, {
          kind: 'question',
          selections: [{ optionIndices: [2] }, { optionIndices: [], text: 'a release' }],
        }),
      ).toEqual({ ok: true })
      expect(server.answers.get(requestId)).toEqual({
        answers: { where: { answers: ['New'] }, why: { answers: ['a release'] } },
      })
    } finally {
      w.dispose()
    }
  })
})

describe('Grok leaving plan mode by itself', () => {
  it('turns the session off plan mode and asks nothing', async () => {
    const w = await grok()
    try {
      await setMode(w, 'review')
      await say(w, 'add the flag')
      const server = grokServers.get(w.handle)!
      server.pushStampedUpdate({
        sessionUpdate: 'current_mode_update',
        currentModeId: 'default',
      })
      await w.finish(PLAN)
      await vi.waitFor(() => expect(w.modes.value()).toBe('off'))
      await vi.waitFor(async () => expect((await w.handle.state()).phase).toBe('idle'))
      expect(await planAsk(w)).toBeUndefined()
    } finally {
      w.dispose()
    }
  })
})

describe('what counts as a plan', () => {
  it('is a finished text, not a question or a short reply', () => {
    expect(readsAsPlan(PLAN)).toBe(true)
    expect(readsAsPlan('Done.')).toBe(false)
    expect(readsAsPlan(`${PLAN}\n\nShould I keep the old name?`)).toBe(false)
    expect(readsAsPlan(undefined)).toBe(false)
  })

  it('takes a verdict only from an approval or a rejection', () => {
    expect(planVerdict({ decision: 'approve', autoAcceptEdits: true })).toEqual({
      approved: true,
      autoAcceptEdits: true,
    })
    expect(planVerdict({ decision: 'reject', feedback: '  ' })).toEqual({
      approved: false,
      feedback: undefined,
    })
    expect(planVerdict({ decision: 'maybe' })).toBeUndefined()
  })
})
