/**
 * THE OVERSEER DECIDES A PROMPT, ON THE SYNC WRITE ENTRY POINT (POD-156): `podium overseer answer`
 * and `podium overseer hold`.
 *
 * NARROW ON PURPOSE. It is the one way an overseer answers anything (`effects.create` stays closed
 * to `session.answer`), and it takes only what the policy leaves to it NOW: a prompt or an offer
 * that is open, in a session of its own person, that Podium does not accept by itself and that does
 * not wait for the person. A prompt it may not see is refused like one that is not there. It never
 * grants for always.
 *
 * WHO ANSWERED STAYS TRUE. The answer is a `session.answer` record written by the overseer's
 * session, so its run asks again whether that session still oversees: turned off meanwhile, it is
 * not delivered. The action of an offer reaches the agent as the overseer's message.
 *
 * TRANSPORTS: the relay only, and only while the run is open (`overseer-rules.ts`).
 */
import { type CommandDef, defineCommands } from '@podium/commands'
import type { AwayPolicy, SessionId, UserId } from '@podium/model'
import type { SyncSubmitRefusal } from '@podium/protocol'
import { z } from 'zod'
import type { ApiServices } from '../../api-services'
import type { CommandPrincipal } from '../../command-principal'
import type { SessionStore } from '../../store'
import type { OverseerRunRow } from '../../store/overseer'
import { SESSION_ANSWER_KIND } from '../interactions/answer-submit'
import { type MessageDeliveryService, senderFromPrincipal } from '../messages/service'
import { SyncWriteRefused } from '../sync-write/entry'
import {
  NO_TARGET,
  refuseTarget,
  type SyncWriteContext,
  type SyncWriteRegistry,
} from '../sync-write/registry'
import { decideAction, isCutShort, mayAnswerWith } from './policy'
import {
  type AwayPrompt,
  answeredText,
  answerFrom,
  answersSent,
  awayPolicyOf,
  decisionOn,
  findPrompt,
  firstLine,
  holdPrompt,
  offerMessageId,
  specOf,
  waitsForReset,
} from './prompts'

const PromptId = z.string().min(1).max(300)

const AnswerInput = z.object({
  id: PromptId,
  /** One number for each question, from 1. */
  options: z.array(z.number().int().min(1)).min(1).max(20).optional(),
  text: z.string().trim().min(1).max(8_000).optional(),
})
const HoldInput = z.object({ id: PromptId, why: z.string().trim().min(1).max(1_000) })

const OWN = {
  action: 'write',
  exposure: ['relay'],
  conflict: 'single-writer',
  visibility: 'personal',
} as const

export const overseerPromptCommands = defineCommands('overseer', {
  answer: {
    input: AnswerInput,
    ...OWN,
    cli: { summary: 'Decide a prompt or an offer the policy leaves to the overseer.' },
  },
  hold: {
    input: HoldInput,
    ...OWN,
    cli: { summary: 'Keep a prompt or an offer for the person.' },
  },
} satisfies Record<'answer' | 'hold', CommandDef>)

export interface OverseerPromptDeps {
  readonly store: SessionStore
  readonly effects: Pick<ApiServices['effects'], 'createInUnit'>
  readonly messages: Pick<MessageDeliveryService, 'sendInTransaction'>
  readonly sessionColumns: Pick<ApiServices['sessionColumns'], 'clearOffer'>
}

const refuse = (kind: Exclude<SyncSubmitRefusal['kind'], 'invalid'>, message: string): never => {
  throw new SyncWriteRefused({ kind, message })
}
const invalid = (message: string): never => {
  throw new SyncWriteRefused({ kind: 'invalid', message })
}

/** The overseer session behind the call and its person, while it oversees. */
const callerOf = (principal: CommandPrincipal) =>
  principal.kind === 'agent' &&
  principal.capability.overseer === true &&
  principal.capability.scope.kind === 'oversight'
    ? { sessionId: principal.agentSessionId as SessionId, person: principal.onBehalfOf }
    : undefined

const targetOf =
  (command: string) =>
  (_input: unknown, { principal }: { principal: CommandPrincipal }) =>
    callerOf(principal) === undefined
      ? refuseTarget({
          kind: 'unauthorized',
          message: `${command} is only callable by an overseer session while its person is away`,
        })
      : NO_TARGET

interface Decidable {
  readonly prompt: AwayPrompt
  readonly run: OverseerRunRow
  readonly policy: AwayPolicy
  readonly caller: { readonly sessionId: SessionId; readonly person: UserId }
}

/** The prompt, when it is this overseer's to decide now; refused otherwise. */
async function decidable(
  store: SessionStore,
  principal: CommandPrincipal,
  id: string,
): Promise<Decidable> {
  const caller = callerOf(principal) ?? refuse('unauthorized', 'this overseer run is over')
  const run = await store.overseer.openRun(caller.person)
  if (run === undefined || run.sessionId !== caller.sessionId)
    return refuse('conflict', 'this overseer run is over')
  const prompt = await findPrompt(store, caller.person, id)
  if (prompt === undefined)
    return refuse('target-not-found', `no open prompt or offer ${id}; it may be answered already`)
  if (prompt.row.id === caller.sessionId)
    return refuse('unauthorized', 'an overseer does not answer its own prompts')
  if ((await store.overseer.openItems(run)).some((item) => item.promptId === id))
    return refuse('conflict', 'it is held: it waits for the person now')
  if (waitsForReset(prompt))
    return refuse('conflict', 'the plan is used up; Podium continues the session at the reset')
  const policy = await awayPolicyOf(store, caller.person)
  const decision = decisionOn(prompt, policy)
  if (decision.by === 'hold')
    return refuse('unauthorized', `it waits for the person. ${decision.why ?? ''}`.trim())
  // Podium's own answers all failed: then it is the overseer's.
  const failed =
    'ask' in prompt && (await answersSent(store, 'away-answer', prompt.id)).next === undefined
  if (decision.by === 'accept' && !failed)
    return refuse('conflict', 'Podium accepts the recommended option of this one by itself')
  return { prompt, run, policy, caller }
}

export function registerOverseerPrompts(
  registry: SyncWriteRegistry,
  deps: OverseerPromptDeps,
): void {
  const { store } = deps

  const answerAsk = async (
    ctx: SyncWriteContext,
    { prompt, caller }: Decidable,
    input: z.infer<typeof AnswerInput>,
  ): Promise<string> => {
    if (!('ask' in prompt)) return refuse('conflict', 'not a prompt')
    const spec = specOf(prompt.ask)
    const read = answerFrom(spec, input)
    if (!read.ok) return invalid(read.message)
    if (!mayAnswerWith(spec, read.answer))
      return refuse('unauthorized', 'that option is a payment or a sign-in: only the person can')
    if (isCutShort(spec) && read.answer.kind === 'permission' && read.answer.decision !== 'deny')
      return refuse('unauthorized', 'you see only a part of it: refuse it, or hold it')
    const sent = await answersSent(store, 'overseer-answer', prompt.id)
    if (sent.pending) return refuse('conflict', 'your answer to it is on its way')
    if (sent.next === undefined)
      return refuse('conflict', 'your answers to it could not be delivered; hold it for the person')
    await deps.effects.createInUnit(ctx.ledger, {
      id: sent.next.effectId,
      kind: SESSION_ANSWER_KIND,
      target: { kind: 'session', id: prompt.ask.sessionId },
      input: { via: 'interaction', interactionId: prompt.ask.id, answer: read.answer },
      createdBy: caller.person,
      actor: `session:${caller.sessionId}`,
    })
    return answeredText(spec, read.answer)
  }

  const takeAction = async (
    ctx: SyncWriteContext,
    { prompt, policy }: Decidable,
    input: z.infer<typeof AnswerInput>,
  ): Promise<string> => {
    if (!('offer' in prompt)) return refuse('conflict', 'not an offer')
    const { offer, row } = prompt
    if (input.options?.length !== 1) return invalid('name the action to take with one --option <n>')
    const action = offer.actions[(input.options[0] ?? 0) - 1]
    if (action === undefined) return invalid(`there is no option ${input.options[0]}`)
    if (action.input && input.text === undefined)
      return invalid(`"${action.label}" needs your words: add --text "…"`)
    const decision = decideAction(action, policy)
    if (decision.by === 'hold')
      return refuse(
        'unauthorized',
        `that action waits for the person. ${decision.why ?? ''}`.trim(),
      )
    const sent = await deps.messages.sendInTransaction(
      ctx.ledger,
      senderFromPrincipal(ctx.principal),
      {
        // The same id as Podium's own: whoever takes an offer, it is taken once.
        messageId: offerMessageId(row.id, offer),
        to: { kind: 'session', id: row.id },
        kind: 'message',
        urgency: 'next-turn',
        lifecycle: 'wake',
        body: decidedOfferBody(firstLine(offer.message), action.label, [
          action.prompt,
          ...(input.text ? [input.text] : []),
        ]),
      },
    )
    if (sent.disposition === 'dead_letter')
      return refuse('conflict', 'the session cannot be reached; hold the offer for the person')
    // The brake on repeated wakes: the message would lie there until something else wakes it.
    if (sent.message.lifecycle !== 'wake' && row.status !== 'live')
      return refuse(
        'conflict',
        'you woke an agent of this task just now; answer again in ten minutes, or hold the offer',
      )
    await deps.sessionColumns.clearOffer(ctx.ledger, row.id)
    return `Offer “${firstLine(offer.message)}”: ${action.label}${input.text ? `: ${firstLine(input.text)}` : ''}`
  }

  registry.register({
    name: 'overseer.answer',
    def: overseerPromptCommands.defs.answer,
    target: targetOf('overseer.answer'),
    handle: async (ctx, input) => {
      const found = await decidable(store, ctx.principal, input.id)
      const { prompt, run } = found
      const body = await ('ask' in prompt ? answerAsk : takeAction)(ctx, found, input)
      await store.overseer.append(
        run,
        {
          kind: 'decided',
          body,
          sessionId: prompt.row.id,
          issueId: prompt.row.issueId ?? null,
          promptId: prompt.id,
        },
        new Date().toISOString(),
      )
      return { ok: true as const, answered: body }
    },
  })

  registry.register({
    name: 'overseer.hold',
    def: overseerPromptCommands.defs.hold,
    target: targetOf('overseer.hold'),
    handle: async (ctx, input) => {
      const { prompt, run } = await decidable(store, ctx.principal, input.id)
      await holdPrompt(store, run, prompt, input.why, Date.now())
      return { ok: true as const }
    },
  })
}

/** The message that takes an offer's action for the overseer. */
const decidedOfferBody = (offer: string, label: string, prompt: readonly string[]): string =>
  [
    `The person you work for is away. I am their overseer: an agent they let decide on offers meanwhile, not the person. For your offer "${offer}" I choose "${label}":`,
    '',
    ...prompt,
  ].join('\n')
