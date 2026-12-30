/**
 * A TOOL PERMISSION ANSWERED THROUGH THE PROGRAM'S OWN HOOK (POD-248), end to end but for the
 * program: a real HTTP post to the daemon's hook ingest, the real terminal driver, and a server
 * whose away mode decides. What the driver does with a held hook is
 * `packages/harness/src/driver/families/terminal/runtime.test.ts`.
 */
import { claudeHookSettings } from '@podium/harness/adapters/claude-code/instrumentation'
import { startHookIngest } from '@podium/harness/driver/host'
import type { SessionId } from '@podium/model'
import { AwayPolicy, mintDeviceId } from '@podium/model'
import { type InteractionAskSpec, isPermissionHookAsk } from '@podium/protocol'
import {
  type DaemonMessage,
  type MachineCommandMessage,
  SessionAnswerCommandBody,
} from '@podium/protocol/daemon'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionAnswerCommand } from '../../daemon/src/runtime/answer-command'
import { createTerminalRuntime, type TerminalHostPorts } from '../../daemon/src/runtime/host'
import { terminalProfileFor } from '../../daemon/src/runtime/registry'
import { driverSlotsOver } from '../../daemon/src/session/driver-slots.js'
import { SessionRegistry as DaemonSessionRegistry } from '../../daemon/src/session/registry.js'
import { userCommandPrincipal } from './command-principal'
import { HOLD_AFTER_MS } from './modules/away/away-mode'
import { decidePrompt } from './modules/away/policy'
import { answerThroughEffect, settledResult } from './modules/interactions/answer-submit'
import { podiumCanAnswer } from './modules/interactions/service'
import { jobKinds } from './modules/jobs/kinds'
import { awayFixture, disposeAwayFixtures } from './test-support/away-fixture'
import { runJobNow } from './test-support/jobs'
import { reportToServer } from './test-support/machine-reports'

const closers: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of closers.splice(0)) await close()
  await disposeAwayFixtures()
})

const PROFILE = terminalProfileFor('claude-code')!

/** Where the installed hook posts to. */
const permissionUrl = (endpoint: string): string =>
  JSON.parse(claudeHookSettings(endpoint)).hooks.PermissionRequest[0].hooks[0].url

/** The server of `awayFixture` and, on its machine, the daemon's hook ingest and Claude driver. */
async function setUp() {
  const f = await awayFixture((message) => {
    if (message.type !== 'machineCommand' || message.kind !== 'session.answer') return
    // The command a daemon found at its start is run by the daemon of then.
    void daemon.answer(message)
  })
  let ingress = Promise.resolve()
  /** Runs when the server has answered whether the person is away. */
  const gate: { asked?: () => void } = {}
  const send = (message: DaemonMessage) => {
    ingress = ingress.then(async () => await f.reg.gateway.routeDaemonFrame(f.machineId, message))
  }
  const settled = async () => {
    await ingress
    await f.reg.live.sessions.runtimeEventGate.replayBoardProjection()
  }
  const startDaemon = async () => {
    const host = {
      send,
      now: () => Date.now(),
      trackedState: () => undefined,
      readHistory: async () => ({ items: [], hasMore: false }),
      setTimer: (fn: () => void, delay: number) => setTimeout(fn, delay),
      clearTimer: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
      // As `host-runtime.ts` asks it.
      podiumDecidesPermissions: async (sessionId: SessionId) => {
        const seat = await f.relay(sessionId, 'issues', 'seat', {})
        const said = seat.ok ? (seat.result as { personAway?: true; awayUntil?: string }) : {}
        gate.asked?.()
        if (!said.personAway) return undefined
        return said.awayUntil ? { until: Date.parse(said.awayUntil) } : {}
      },
    } as unknown as TerminalHostPorts
    const runtime = createTerminalRuntime(
      host,
      undefined,
      driverSlotsOver(new DaemonSessionRegistry()),
    )
    const ingest = await startHookIngest({
      port: 0,
      onPayload: runtime.onHookPayload,
      sessionKey: (sessionId) => `key-of-${sessionId}`,
      holdPermission: runtime.holdPermission,
    })
    const command = sessionAnswerCommand({ handle: (id) => runtime.handleFor(id) })
    const stop = async () => {
      await ingest.close()
      runtime.dispose()
    }
    closers.push(stop)
    return {
      runtime,
      ingest,
      stop,
      answer: async (message: MachineCommandMessage) => {
        const outcome = await command.run(SessionAnswerCommandBody.parse(message.body), {
          commandId: message.id,
          partition: message.partition,
          signal: new AbortController().signal,
          repeated: false,
        } as never)
        await reportToServer(f.reg, f.machineId, 'machineCommandResult', {
          epoch: message.epoch,
          id: message.id,
          ...outcome,
        } as never)
      },
    }
  }
  let daemon = await startDaemon()
  const drive = (sessionId: SessionId, rebind = false) =>
    daemon.runtime.register(
      {
        sessionId,
        agentKind: 'claude-code',
        cwd: '/r',
        resume: null,
        ...(rebind ? { rebind } : {}),
      },
      PROFILE,
    )
  const driven = async (sessionId: SessionId) => {
    await f.reg.gateway.routeDaemonFrame(f.machineId, {
      type: 'bind',
      sessionId,
      cmd: 'claude',
      cwd: '/r',
      agentKind: 'claude-code',
      geometry: { cols: 80, rows: 24 },
      driverId: PROFILE.driverId,
    })
    drive(sessionId)
    return sessionId
  }
  /** Claude Code asks whether it may run a command. */
  const asks = (sessionId: SessionId, command: string, more: object = {}) => {
    const abort = new AbortController()
    const decision = fetch(permissionUrl(daemon.ingest.sessionEndpointFor(sessionId)), {
      method: 'POST',
      signal: abort.signal,
      body: JSON.stringify({
        hook_event_name: 'PermissionRequest',
        tool_name: 'Bash',
        tool_input: { command, ...more },
      }),
    }).then(async (response) => {
      const body = (await response.json()) as {
        hookSpecificOutput?: { decision: { behavior: string } }
      }
      return body.hookSpecificOutput?.decision
    })
    decision.catch(() => {})
    return { decision, personAnswers: () => abort.abort() }
  }
  const rows = async (sessionId: SessionId) => {
    await settled()
    return await f.store.interactions.listForSession(sessionId)
  }
  const held = async (sessionId: SessionId) =>
    await vi.waitFor(async () => {
      const row = (await rows(sessionId)).find((one) => one.status === 'asked')
      expect(row && isPermissionHookAsk(row.id) && podiumCanAnswer(row)).toBe(true)
      return row!
    })
  const rowIs = async (sessionId: SessionId, id: string, want: object) =>
    await vi.waitFor(async () =>
      expect((await rows(sessionId)).find((row) => row.id === id)).toMatchObject(want),
    )
  const holdsEnd = async () => {
    const kind = 'reaction.interactions.end-permission-holds'
    for (const row of await f.store.database.jobs.ofKind(f.store.workspaceId, kind)) {
      const ran = await runJobNow(f.store.database, jobKinds, {
        kind,
        workspace: f.store.workspaceId,
        key: row.key,
        services: async () => f.reg.services,
      })
      if (ran?.error) throw ran.error
    }
  }
  const sessionId = await driven(await f.session())
  return {
    ...f,
    sessionId,
    driven,
    asks,
    rows,
    held,
    gate,
    rowIs,
    settled,
    at: async (ms: number) => {
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + ms)
      await f.look()
      vi.restoreAllMocks()
    },
    /** The person turns away mode off. */
    returns: async () => {
      await f.save(false)
      await holdsEnd()
    },
    /** The daemon ends and a new one takes the session over; the program lives on. */
    restartDaemon: async () => {
      await daemon.stop()
      daemon = await startDaemon()
      drive(sessionId, true)
      await settled()
    },
  }
}

/** Away, with an overseer that runs. */
async function away() {
  const f = await setUp()
  await f.away(true)
  await f.look()
  const overseer = await f.driven(await f.overseer())
  return { ...f, overseer }
}

describe('a tool permission of a terminal session', () => {
  it('is not held while the person is there', async () => {
    const f = await setUp()
    expect(await f.asks(f.sessionId, 'git status').decision).toBeUndefined()
    expect(await f.rows(f.sessionId)).toEqual([])
    expect((await f.relay(f.sessionId, 'issues', 'seat', {})).result).not.toHaveProperty(
      'personAway',
    )
  })

  it('is allowed by Podium where the policy accepts it, and the record says so', async () => {
    const f = await away()
    const hook = f.asks(f.sessionId, 'git status')
    const row = await f.held(f.sessionId)
    await f.look()
    expect(await hook.decision).toEqual({ behavior: 'allow' })
    await f.rowIs(f.sessionId, row.id, {
      status: 'answered',
      answeredBy: 'policy',
      deliveredVia: 'structured',
      answer: { kind: 'permission', decision: 'allow-once' },
    })
  })

  it('waits for the overseer where it is hard to undo, and its answer goes the same way', async () => {
    const f = await away()
    const hook = f.asks(f.sessionId, 'git push origin main')
    const row = await f.held(f.sessionId)
    await f.look()
    const reply = await f.submit(f.overseer, 'overseer.answer', { id: row.id, options: [2] })
    expect(reply).toMatchObject({ ok: true, result: { outcome: 'applied' } })
    expect(await hook.decision).toMatchObject({ behavior: 'deny' })
    await f.rowIs(f.sessionId, row.id, { status: 'answered', answeredBy: 'agent' })
  })

  it('is judged as the shell gets it: every line, all of it, and what else the call sets', async () => {
    const f = await away()
    const judged = async (command: string, more?: object) => {
      const hook = f.asks(f.sessionId, command, more)
      const row = await f.held(f.sessionId)
      const { by } = decidePrompt(
        { kind: 'permission', payload: row.payload } as InteractionAskSpec,
        AwayPolicy.parse({}),
        '/w/proj',
      )
      hook.personAnswers()
      await f.rowIs(f.sessionId, row.id, { status: 'superseded' })
      return { by, payload: row.payload as Record<string, unknown> }
    }
    for (const [command, by] of [
      ['echo ok\nls', 'accept'],
      ['echo ok\npodium auth mint-session', 'hold'],
      ['echo ok\npodium auth login', 'hold'],
      ['echo ok\npodium stop', 'overseer'],
      ['echo ok\nstripe charges create --amount 5', 'hold'],
      ['echo ok\ntouch ~/x', 'overseer'],
      [`echo ${'a'.repeat(5000)}`, 'accept'],
    ] as const)
      expect([command, (await judged(command)).by]).toEqual([command, by])

    const long = `echo ${'a'.repeat(9000)}`
    const cut = await judged(long)
    expect(cut).toMatchObject({ by: 'overseer', payload: { inputCut: true } })
    expect(cut.payload.input).toBe(long.slice(0, 8192))

    expect(
      await judged('ls', { dangerouslyDisableSandbox: true, description: 'List' }),
    ).toMatchObject({
      by: 'overseer',
      payload: { cautions: ['It asks to run outside Claude Code’s sandbox.'] },
    })
  })

  it('that the overseer sees only in part is not its to allow', async () => {
    const f = await away()
    const hook = f.asks(f.sessionId, `touch ~/x ${'a'.repeat(9000)}`)
    const row = await f.held(f.sessionId)
    await f.look()
    const answers = async (option: number) =>
      await f.submit(f.overseer, 'overseer.answer', { id: row.id, options: [option] })
    expect(await answers(1)).toMatchObject({ ok: false })
    expect(await answers(2)).toMatchObject({ ok: true })
    expect(await hook.decision).toMatchObject({ behavior: 'deny' })
  })

  it('is held for the person where it pays or signs in, and then taken from them', async () => {
    const f = await away()
    const hook = f.asks(f.sessionId, 'gh auth login')
    const row = await f.held(f.sessionId)
    await f.at(HOLD_AFTER_MS)
    expect((await f.log()).filter((entry) => entry.kind === 'held')).toHaveLength(1)
    const settled = await answerThroughEffect(
      f.reg.services,
      userCommandPrincipal(f.store.workspaceId, f.me, 'admin'),
      { kind: 'session', id: f.sessionId },
      { via: 'interaction', interactionId: row.id, text: 'allow' },
    )
    expect(settledResult(settled)).toMatchObject({ result: { ok: true } })
    expect(await hook.decision).toEqual({ behavior: 'allow' })
    await f.rowIs(f.sessionId, row.id, { status: 'answered', answeredBy: 'human' })
  })

  it('answers the overseer’s own prompts by its own rules', async () => {
    const f = await away()
    const read = f.asks(f.overseer, 'podium session read s1')
    await f.held(f.overseer)
    await f.look()
    expect(await read.decision).toEqual({ behavior: 'allow' })
    const push = f.asks(f.overseer, 'git push')
    await f.held(f.overseer)
    await f.look()
    expect(await push.decision).toMatchObject({ behavior: 'deny' })
  })

  it('answered at the terminal first is not recorded as Podium’s, nor as a named person’s', async () => {
    const f = await away()
    const hook = f.asks(f.sessionId, 'git push origin main')
    const row = await f.held(f.sessionId)
    hook.personAnswers()
    await f.rowIs(f.sessionId, row.id, { status: 'superseded', answeredBy: null, answer: null })
    expect((await f.log()).filter((entry) => entry.promptId === row.id)).toEqual([
      expect.objectContaining({
        kind: 'noted',
        body: 'Answered in the terminal, not by Podium: Bash: git push origin main',
      }),
    ])
    expect(
      await f.reg.services.interactions.answer({
        id: row.id,
        text: 'allow',
        answeredBy: 'human',
        principal: { kind: 'system' } as never,
      }),
    ).toMatchObject({ ok: false, reason: 'already-answered' })
  })

  it('cannot be answered by the session that asks, by another, or for always', async () => {
    const f = await away()
    const other = await f.driven(await f.session())
    const hook = f.asks(f.sessionId, 'git push origin main')
    const row = await f.held(f.sessionId)
    const answer = () => ({
      id: mintDeviceId('eff_'),
      kind: 'session.answer',
      target: { kind: 'session', id: f.sessionId },
      input: { via: 'interaction', interactionId: row.id, text: 'allow' },
    })
    const why: string[] = []
    for (const agent of [f.sessionId, other])
      for (const reply of [
        await f.relay(agent, 'interactions', 'answer', { id: row.id, text: 'allow' }, true),
        await f.relay(agent, 'effects', 'create', answer(), true),
        await f.submit(agent, 'effects.create', answer(), true),
        await f.submit(agent, 'overseer.answer', { id: row.id, options: [1] }, true),
      ])
        why.push(reply.error ?? JSON.stringify(reply.result))
    const each = [
      'interactions.answer is not permitted via relay',
      'no such procedure: effects.create',
      'effects.create is not permitted via relay',
      expect.stringContaining('only callable by an overseer session'),
    ]
    expect(why).toEqual([...each, ...each])
    expect(
      await f.reg.services.interactions.answer({
        id: row.id,
        answer: { kind: 'permission', decision: 'allow-always' },
        answeredBy: 'human',
        principal: { kind: 'system' } as never,
      }),
    ).toMatchObject({ ok: false })
    await f.rowIs(f.sessionId, row.id, { status: 'asked', answerable: 'structured' })
    hook.personAnswers()
  })

  it('held for the person and answered in the terminal leaves the held list', async () => {
    const f = await away()
    const hook = f.asks(f.sessionId, 'gh auth login')
    const row = await f.held(f.sessionId)
    await f.look()
    const run = (await f.run())!
    expect(await f.store.overseer.openItems(run)).toHaveLength(1)
    hook.personAnswers()
    await f.rowIs(f.sessionId, row.id, { status: 'superseded' })
    expect(await f.store.overseer.openItems(run)).toEqual([])
    expect((await f.log()).at(-1)?.body).toContain('Answered in the terminal, not by Podium')
  })

  it('is left to the terminal at once when the person is back', async () => {
    const f = await away()
    const hook = f.asks(f.sessionId, 'git push origin main')
    const row = await f.held(f.sessionId)
    await f.returns()
    // From the commit on, before any machine heard of it.
    expect(podiumCanAnswer((await f.store.interactions.get(row.id))!)).toBe(false)
    expect(await hook.decision).toBeUndefined()
    const late = await f.submit(f.overseer, 'overseer.answer', { id: row.id, options: [1] })
    expect(JSON.stringify(late.result ?? late.error)).toContain('rejected')
    await f.rowIs(f.sessionId, row.id, { status: 'asked', answerable: 'keystroke-emulated' })
    expect(await f.answers(f.sessionId)).toEqual([])
  })

  it('takes back an answer that is still on its way when the person returns', async () => {
    const f = await away()
    const hook = f.asks(f.sessionId, 'git status')
    const row = await f.held(f.sessionId)
    // The machine is out of reach: the answer is ordered, and not handed over.
    f.reg.gateway.detachDaemon(f.machineId)
    await f.look()
    await f.rowIs(f.sessionId, row.id, { status: 'answered', deliveredVia: 'ordered' })
    await f.returns()
    // Never handed over, so it never will be: the machine finds only the release.
    expect(await f.store.machineCommands.get(`answer:${row.id}`)).toMatchObject({
      state: 'cancelled',
    })
    await f.rowIs(f.sessionId, row.id, { status: 'asked', answerable: 'keystroke-emulated' })
    hook.personAnswers()
  })

  it('does not stay held when the person returned while the hook began to wait', async () => {
    const f = await away()
    f.gate.asked = () => {
      f.gate.asked = undefined
      back = f.returns()
    }
    let back: Promise<void> | undefined
    expect(await f.asks(f.sessionId, 'git status').decision).toBeUndefined()
    await back
    for (const row of await f.rows(f.sessionId)) expect(podiumCanAnswer(row)).toBe(false)
    expect(await f.answers(f.sessionId)).toEqual([])
  })

  it('ends its wait when the chosen time is up', async () => {
    const f = await away()
    await f.prefer('away.thisTime.until', new Date(Date.now() + 1_500).toISOString())
    const hook = f.asks(f.sessionId, 'git push origin main')
    const row = await f.held(f.sessionId)
    expect(await hook.decision).toBeUndefined()
    await f.rowIs(f.sessionId, row.id, { status: 'asked', answerable: 'keystroke-emulated' })
  })

  it('goes back to the terminal alone when the daemon restarts, and nothing is allowed', async () => {
    const f = await away()
    const hook = f.asks(f.sessionId, 'git push origin main')
    const row = await f.held(f.sessionId)
    await f.restartDaemon()
    expect(await hook.decision).toBeUndefined()
    await f.rowIs(f.sessionId, row.id, { status: 'asked', answerable: 'keystroke-emulated' })
    const left = (await f.store.interactions.get(row.id))!
    expect(podiumCanAnswer(left)).toBe(false)
    await f.look()
    expect(await f.answers(f.sessionId)).toEqual([])
    // Answered in the terminal, the session works on and the ask is over.
    await reportToServer(f.reg, f.machineId, 'sessionAgentState', {
      sessionId: f.sessionId,
      state: { phase: 'working', since: new Date().toISOString(), nativeSubagentCount: 0 },
    })
    await f.rowIs(f.sessionId, row.id, { status: 'superseded' })
  })

  it('is open again, for the terminal, when an answer finds its hook gone', async () => {
    const f = await away()
    f.asks(f.sessionId, 'git status')
    const row = await f.held(f.sessionId)
    // The hook's daemon is gone and the server has not heard: the answer reaches the next one.
    vi.spyOn(f.reg.services.interactions, 'onDriverAdopted').mockResolvedValue()
    await f.restartDaemon()
    expect(podiumCanAnswer((await f.store.interactions.get(row.id))!)).toBe(true)
    await f.look()
    await f.rowIs(f.sessionId, row.id, {
      status: 'asked',
      answeredBy: null,
      answerable: 'keystroke-emulated',
    })
  })

  it('keeps its wait while another agent of the session opens a menu', async () => {
    const f = await away()
    const hook = f.asks(f.sessionId, 'git push origin main')
    const row = await f.held(f.sessionId)
    await f.reg.services.interactions.onInteractionResolved({
      sessionId: f.sessionId,
      ev: {
        ev: 'asked',
        interaction: {
          id: 'ask:other',
          sessionId: f.sessionId,
          kind: 'permission',
          payload: { v: 1, toolName: 'Write', inputSummary: '/r/a', canAlwaysAllow: false },
          askedAt: new Date().toISOString(),
          source: 'hook',
          answerable: 'keystroke-emulated',
        },
      },
    })
    await f.rowIs(f.sessionId, row.id, { status: 'asked' })
    await f.rowIs(f.sessionId, 'ask:other', { status: 'asked' })
    hook.personAnswers()
  })
})
