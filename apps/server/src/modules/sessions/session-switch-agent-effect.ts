/**
 * GOING ON WITH ANOTHER AGENT OR MODEL, IN THE SAME CONVERSATION (POD-127): the run.
 *
 * A session never changes its harness. So a change of MODEL parks the session and wakes the same
 * conversation on the new model with the person's message. A change of AGENT starts a new session
 * in the same folder, on the same task, that names the old one (`continuesSessionId`): its chat
 * shows the old conversation above its own (`transcript-read.ts`), and the old session is
 * archived in the commit that writes the new one. The new agent gets the latest messages as the
 * context of the person's message, folded in every chat, never as the person's words.
 *
 * NOTHING IS LOST WHEN IT FAILS. Whatever can be refused is checked before the old process is
 * parked. The device keeps the typed text until the record has succeeded, and the old session is
 * archived only by a start that happened: otherwise it stays, and a message wakes it.
 *
 * READY when the machine is linked here, no turn runs and no message waits for one: a switch
 * never cuts a turn. The end of the turn and the machine's link poke it.
 */
import {
  type AgentKind,
  actorUser,
  asSessionId,
  asUserId,
  containsMessageContextMarker,
  type SessionId,
  splitMessageContext,
  type TranscriptItem,
} from '@podium/model'
import type { ApiServices } from '../../api-services'
import { isClientRefusal } from '../../client-error-diagnostics'
import { type UserCommandPrincipal, userCommandPrincipal } from '../../command-principal'
import type { LiveServices } from '../../live/live-services'
import { sessionCommandCtx } from '../../live/session-command-ctx'
import type { SessionRow, SessionStore } from '../../store'
import type { EffectRow } from '../../store/effects'
import { afterCommit } from '../../store/executor/executor'
import type { UsersRepository } from '../../store/users'
import { standingOf } from '../credentials/health'
import type { EffectExecutor, EffectOutcome, EffectRunContext } from '../effects/registry'
import { presentRowOf } from '../live-readings/session-now'
import { capMessageContext } from '../messages/context-providers'
import { processGone } from './after-limit-job'
import { dispatchSessionCommand, prepareSendUploads } from './command-plane'
import {
  runSessionLaunchNow,
  sessionLaunchOf,
  sessionStartAsked,
  spawnThroughLaunchRecord,
} from './launch-submit'
import { NO_LONGER_ALLOWED } from './lifecycle-wish'
import { maySessionCommand } from './model-commands'
import { explicitLaunchSelection } from './session-revival'
import {
  SESSION_SWITCH_AGENT_KIND,
  type SessionSwitchAgentInput,
} from './session-switch-agent-kind'
import { conversationSummary, HANDOFF_TAIL } from './switch-credential'
import { readConversation } from './transcript-conversation'

/** How long the run waits for the old process to end, and how often it looks. */
const PARK_WAIT_MS = 60_000
const PARK_LOOK_MS = 250

export interface SessionSwitchAgentEffectDeps {
  readonly services: ApiServices
  live(): LiveServices
  users: Pick<UsersRepository, 'get'>
  store: SessionStore
}

const failed = (code: string, message: string): EffectOutcome => ({
  status: 'failed',
  error: { code, message },
})
const refused = (message: string): EffectOutcome => failed('refused', message)

/** What the new agent is told beside the person's message. */
export function switchContext(
  from: Pick<SessionRow, 'id' | 'title'>,
  fromAgent: string,
  items: readonly Pick<TranscriptItem, 'role' | 'text'>[],
): string {
  const tail = items.flatMap((item) => {
    if (item.role !== 'user' && item.role !== 'assistant') return []
    // An earlier switch's own context is not what the person said.
    const text = (splitMessageContext(item.text)?.body ?? item.text).trim()
    return text && !containsMessageContextMarker(text) ? [{ role: item.role, text }] : []
  })
  return capMessageContext(
    [
      `You go on with a conversation the person had with another agent (${fromAgent}, session ${from.id}${from.title ? `, "${from.title}"` : ''}). It has stopped. Its files and uncommitted changes are in this folder. The person sees one conversation, so do not introduce yourself or repeat what was said.`,
      ...conversationSummary(tail),
    ].join('\n'),
  )
}

export function registerSessionSwitchAgentEffect(deps: SessionSwitchAgentEffectDeps): void {
  const { store, services } = deps
  const effects = deps.live().effects
  /** Sessions whose switch waits for a turn to end: only their turns' ends ask again. */
  const waiting = new Set<SessionId>()
  const poke = () => effects.runner.poke(SESSION_SWITCH_AGENT_KIND).catch(() => undefined)

  const ready = async (record: EffectRow): Promise<boolean> => {
    const sessionId = record.target.id as SessionId
    const row = await presentRowOf(store, sessionId)
    // Gone meanwhile: the run says so.
    if (!row || row.deletedAt) return true
    if (!deps.live().machines.linkedHere(row.machineId)) return false
    const standing = standingOf(row)
    const busy =
      standing === 'in-turn' ||
      (standing === 'between-turns' && (await store.sync.listQueuedMessages(sessionId)).length > 0)
    if (busy) waiting.add(sessionId)
    else waiting.delete(sessionId)
    return !busy
  }

  /** Park the session and wait until its process has ended. Undefined: it has. */
  const park = async (
    ctx: EffectRunContext<SessionSwitchAgentInput>,
    principal: UserCommandPrincipal,
    sessionId: SessionId,
  ): Promise<EffectOutcome | undefined> => {
    const before = await presentRowOf(store, sessionId)
    if (before && standingOf(before) !== 'not-running') {
      const answer = await services.lifecycleWishes.desire(
        principal,
        false,
        sessionId,
        'hibernated',
        false,
      )
      if (!answer.ok && answer.reason !== 'not running')
        return refused(answer.reason ?? 'The running agent could not be stopped.')
    }
    const until = Date.now() + PARK_WAIT_MS
    for (;;) {
      const row = await store.sessions.getSession(sessionId)
      if (!row || row.deletedAt) return refused('This session is gone.')
      const gone = await processGone(store, row)
      if (gone === 'yes') return undefined
      if (gone === 'failed') return refused('The running agent could not be stopped.')
      if (ctx.stopped.aborted) return { status: 'running' }
      if (Date.now() >= until)
        return failed('timed-out', 'The running agent did not stop in time. Send it again.')
      await new Promise((resolve) => setTimeout(resolve, PARK_LOOK_MS))
    }
  }

  /** How the new session's start ended; `running` while it has not. */
  const startEnd = async (input: SessionSwitchAgentInput): Promise<EffectOutcome> => {
    const sessionId = asSessionId(input.newSessionId)
    if ((await store.sessions.getSession(sessionId)) !== undefined)
      return { status: 'succeeded', result: { sessionId } }
    const id = await sessionLaunchOf(store, sessionId)
    const launch = id === undefined ? undefined : await store.effects.get(id)
    if (launch === undefined)
      return failed('interrupted', 'The server stopped before the switch was made. Send it again.')
    if (launch.status === 'failed')
      return failed(
        launch.error?.code ?? 'failed',
        launch.error?.message ?? 'The new agent did not start.',
      )
    if (launch.status === 'cancelled') return { status: 'cancelled' }
    // It waits for its machine: the sweep looks again (`recover`).
    return { status: 'running' }
  }

  const run = async (ctx: EffectRunContext<SessionSwitchAgentInput>): Promise<EffectOutcome> => {
    const { record, input } = ctx
    const sessionId = record.target.id as SessionId
    if (await sessionStartAsked(store, input.newSessionId)) return await startEnd(input)
    const user = record.createdBy === null ? undefined : await deps.users.get(record.createdBy)
    if (!user || user.disabledAt) return refused(NO_LONGER_ALLOWED)
    const principal = userCommandPrincipal(deps.live().workspaceId, asUserId(user.id), user.role)
    if ((await maySessionCommand(store, record.target, principal)) === undefined)
      return refused('This session is gone, or you may no longer use it.')
    const row = await store.sessions.getSession(sessionId)
    if (!row || row.deletedAt || row.archived) return refused('This session is gone.')
    const machine = await store.machines.getMachine(row.machineId)
    const agent = machine?.inventory?.agents.find((entry) => entry.kind === input.agentKind)
    if (agent?.installed !== true) return refused('That agent is not installed on this machine.')

    const writer = deps.live().sessions.serverWriter
    const command = await sessionCommandCtx(
      { services, live: deps.live() },
      principal.capability,
      false,
      'trpc',
      writer,
    )
    const sameAgent = input.agentKind === (row.agentKind as AgentKind)
    if (sameAgent && !row.resumeValue)
      return refused('This conversation cannot be resumed yet, so its model cannot change.')
    // Asked before the park, so a model the agent will not take leaves the old one running.
    if (input.model !== undefined || input.effort !== undefined)
      await explicitLaunchSelection(
        store,
        { ownerUserId: principal.user, machineId: row.machineId, agentKind: input.agentKind },
        selectionOf(input),
      )
    const uploads = await prepareSendUploads(
      command,
      { sessionId, ...(input.attachments ? { attachments: input.attachments } : {}) },
      'sessions.resumeAndSend',
    )
    if (uploads) return refused(uploads)
    if (await ctx.cancelRequested()) return { status: 'cancelled' }

    await ctx.stage('stopping')
    const stuck = await park(ctx, principal, sessionId)
    if (stuck) return stuck
    if (await ctx.cancelRequested()) return { status: 'cancelled' }

    await ctx.stage('starting')
    if (sameAgent) {
      const sent = await dispatchSessionCommand(command, 'resumeAndSend', {
        sessionId,
        text: input.text,
        ...(input.attachments ? { attachments: input.attachments } : {}),
        mutationId: input.messageId,
        ...selectionOf(input),
      })
      return sent.ok
        ? { status: 'succeeded', result: { sessionId } }
        : refused(sent.reason ?? 'The message could not be sent.')
    }

    const said = await readConversation(
      async (page) =>
        await services.transcripts.read(
          page,
          { kind: 'user', id: principal.user },
          { thread: true },
        ),
      { sessionId, direction: 'before', limit: HANDOFF_TAIL },
    )
    await store.transact(async () => {
      await services.messages.recordContinued(
        writer,
        {
          kind: 'operator',
          attribution: { actor: actorUser(principal.user), onBehalfOf: principal.user },
          delegationRef: null,
        },
        {
          id: input.messageId,
          sessionId: asSessionId(input.newSessionId),
          text: input.text,
          ...(input.attachments ? { attachments: input.attachments } : {}),
          context: switchContext(row, row.agentKind, said.items),
        },
      )
      await spawnThroughLaunchRecord(services.effects, writer, {
        sessionId: asSessionId(input.newSessionId),
        ownerUserId: principal.user,
        cwd: row.cwd,
        agentKind: input.agentKind,
        machineId: row.machineId,
        continuesSessionId: sessionId,
        wakeMessageId: input.messageId,
        ...selectionOf(input),
        ...(input.credentialId !== undefined ? { credentialId: input.credentialId } : {}),
        ...(row.title ? { title: row.title } : {}),
        ...(row.name ? { name: row.name } : {}),
        ...(row.issueId ? { issueId: row.issueId } : {}),
        ...(row.concertmaster ? { concertmaster: true } : {}),
      })
    })
    await runSessionLaunchNow({ live: deps.live, store }, input.newSessionId)
    return await startEnd(input)
  }

  const executor: EffectExecutor<SessionSwitchAgentInput> = {
    kind: SESSION_SWITCH_AGENT_KIND,
    ready,
    run: async (ctx) => {
      try {
        return await run(ctx)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        return failed(isClientRefusal(error) ? 'refused' : 'failed', message)
      }
    },
    recover: async ({ record, input }) => {
      // The same session: its message is stored in the commit that wakes it.
      if ((await services.messages.message(input.messageId)) && !(await startAsked(input)))
        return { status: 'succeeded', result: { sessionId: record.target.id } }
      return await startEnd(input)
    },
  }
  const startAsked = async (input: SessionSwitchAgentInput) =>
    await sessionStartAsked(store, input.newSessionId)
  effects.executors.register(executor)

  const { bus } = deps.live()
  bus.on('machine.connected', poke)
  bus.on('session.agentStateSaved', ({ sessionId }) => {
    // In the report's transaction: asked again once the state it reads is saved.
    if (waiting.has(sessionId)) afterCommit(poke, 'switch-agent-turn-ended')
  })
  bus.on('session.statusChanged', ({ sessionId }) => {
    if (waiting.has(sessionId)) afterCommit(poke, 'switch-agent-status-changed')
  })
}

const selectionOf = (input: SessionSwitchAgentInput) => ({
  ...(input.model !== undefined ? { model: input.model } : {}),
  ...(input.effort !== undefined ? { effort: input.effort } : {}),
})
