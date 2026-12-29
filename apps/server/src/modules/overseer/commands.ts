/**
 * THE OVERSEER'S LOG, ITS BLOCKED ITEMS AND ITS MESSAGES ON THE SYNC WRITE ENTRY POINT (POD-163;
 * docs/design/POD-149-overseer.md §4). The handover is `away/handover-sync-write.ts`.
 *
 * TWO CALLERS, AND NO COMMAND TAKES BOTH. An overseer writes to the CALLING session's run, found
 * from the capability and never named in the input, over the relay. Its person writes to it and
 * answers what it left for them, over tRPC. `overseer.log` is the overseer's read of its own run.
 *
 * WHAT PUSHES is not decided here: the reaction on a blocked entry does (`push.ts`).
 */
import { type CommandDef, defineCommands } from '@podium/commands'
import {
  type IssueId,
  type OverseerEntryKind,
  type OverseerEntryWire,
  type SessionId,
  SessionIdField,
  type UserId,
} from '@podium/model'
import { z } from 'zod'
import type { ApiServices } from '../../api-services'
import type { CommandPrincipal } from '../../command-principal'
import type { SessionStore } from '../../store'
import type { OverseerRunRow } from '../../store/overseer'
import { overseerEntryWireOf } from '../away/records'
import { SyncWriteRefused } from '../sync-write/entry'
import { NO_TARGET, refuseTarget, type SyncWriteRegistry } from '../sync-write/registry'
import { answerItem, promptWaits, writeToOverseer } from './person'
import { tell } from './tell'

const TEXT_MAX_CHARS = 4_000
const Text = z.string().trim().min(1).max(TEXT_MAX_CHARS)
const ItemId = z.string().min(1).max(200)
/** The session or task a line is about. */
const About = { sessionId: SessionIdField.optional(), issue: z.string().min(1).max(200).optional() }

const LineInput = z.object({ text: Text, ...About }).strict()
const BlockInput = z.union([
  /** Raise what is held to blocked. */
  z.object({ item: ItemId }).strict(),
  z
    .object({
      /** What is needed. */
      text: Text,
      /** Why only the person can do it. */
      why: Text,
      options: z.array(z.string().trim().min(1).max(200)).max(6).optional(),
      ...About,
    })
    .strict(),
])
const ClearInput = z.object({ item: ItemId }).strict()
const TellInput = z
  .object({
    to: z.array(z.string().trim().min(1).max(200)).min(1).max(20),
    text: Text,
    expectReply: z.boolean().optional(),
  })
  .strict()
export const OverseerLogInput = z
  .object({
    /** Only entries after this one. */
    since: ItemId.optional(),
    limit: z.number().int().min(1).max(500).optional(),
  })
  .strict()
const WriteInput = z.object({ text: Text }).strict()
const AnswerItemInput = z.object({ item: ItemId, answer: Text }).strict()

const byOverseer = <In extends z.ZodTypeAny>(input: In, summary: string) =>
  ({
    input,
    action: 'write',
    exposure: ['relay'],
    conflict: 'append',
    visibility: 'personal',
    cli: { summary },
  }) as const satisfies CommandDef
const byPerson = <In extends z.ZodTypeAny>(input: In, summary: string) =>
  ({
    input,
    action: 'write',
    exposure: ['trpc'],
    conflict: 'append',
    visibility: 'personal',
    cli: { summary },
  }) as const satisfies CommandDef

export const overseerLogCommands = defineCommands('overseer', {
  note: byOverseer(LineInput, 'Log something worth telling the person.'),
  decided: byOverseer(LineInput, 'Log a judgement made for the person.'),
  moved: byOverseer(LineInput, 'Log what was started, stopped, restarted or staged.'),
  say: byOverseer(LineInput, 'Reply to the person in the log.'),
  block: byOverseer(BlockInput, 'Leave what only the person can do; it may push.'),
  clear: byOverseer(ClearInput, 'Close an item that needs the person no more.'),
  tell: byOverseer(TellInput, 'Message the person’s sessions; it wakes them.'),
  write: byPerson(WriteInput, 'Write to your overseer.'),
  answerItem: byPerson(AnswerItemInput, 'Answer something that waits for you.'),
})

const LINES = {
  note: 'noted',
  decided: 'decided',
  moved: 'moved',
  say: 'said',
} as const satisfies Record<string, OverseerEntryKind>

const NOT_AN_OVERSEER = refuseTarget({
  kind: 'unauthorized',
  message: 'this command is only callable by an overseer session',
})
const NOT_A_PERSON = refuseTarget({
  kind: 'unauthorized',
  message: 'this command is only callable by a person',
})

const conflict = (message: string) => new SyncWriteRefused({ kind: 'conflict', message })
const invalid = (message: string) => new SyncWriteRefused({ kind: 'invalid', message })

/** The overseer session behind the call and its person, from the capability alone. */
const overseerOf = (principal: CommandPrincipal) =>
  principal.kind === 'agent' && principal.capability.overseer === true
    ? { sessionId: principal.agentSessionId, person: principal.onBehalfOf }
    : undefined

export type OverseerServices = Pick<
  ApiServices,
  'messages' | 'issues' | 'sessionRecords' | 'effects'
>

export function registerOverseerCommands(
  registry: SyncWriteRegistry,
  store: SessionStore,
  services: OverseerServices,
): void {
  const ports = { store, services }
  const { defs } = overseerLogCommands

  /** The calling overseer's run, while it works. */
  const working = async (principal: CommandPrincipal) => {
    const caller = overseerOf(principal)
    if (caller === undefined) throw new SyncWriteRefused(NOT_AN_OVERSEER.syncWriteRefused)
    const run = await store.overseer.openRun(caller.person)
    if (run?.sessionId !== caller.sessionId || run.handoverAskedAt !== null)
      throw conflict('this overseer run is over')
    return { ...caller, run }
  }

  const byOverseerOnly = (_input: unknown, { principal }: { principal: CommandPrincipal }) =>
    overseerOf(principal) === undefined ? NOT_AN_OVERSEER : NO_TARGET
  const byPersonOnly = (_input: unknown, { principal }: { principal: CommandPrincipal }) =>
    principal.kind === 'user' ? NO_TARGET : NOT_A_PERSON
  const personOf = (principal: CommandPrincipal): UserId => {
    if (principal.kind !== 'user') throw new SyncWriteRefused(NOT_A_PERSON.syncWriteRefused)
    return principal.user
  }

  /** What an entry is about: the person's own session, and the task it names or works on. */
  const about = async (
    person: UserId,
    input: { sessionId?: SessionId | undefined; issue?: string | undefined },
  ): Promise<{ sessionId?: SessionId; issueId?: IssueId }> => {
    const session = input.sessionId ? await store.sessions.getSession(input.sessionId) : undefined
    if (input.sessionId && session?.ownerUserId !== person)
      throw invalid('there is no such session among those you oversee')
    if (input.issue === undefined)
      return session
        ? { sessionId: session.id, ...(session.issueId ? { issueId: session.issueId } : {}) }
        : {}
    const { reports } = services.issues
    const issueId = await reports.resolveRef(input.issue).catch(() => undefined)
    if (issueId === undefined || !(await reports.has(issueId)))
      throw invalid('there is no such task')
    return { ...(session ? { sessionId: session.id } : {}), issueId }
  }

  const append = async (
    run: OverseerRunRow,
    entry: Parameters<SessionStore['overseer']['append']>[1],
  ) => ({ ok: true as const, item: (await store.overseer.append(run, entry, nowIso())).id })

  for (const [name, kind] of Object.entries(LINES) as [keyof typeof LINES, OverseerEntryKind][])
    registry.register({
      name: `overseer.${name}`,
      def: defs[name],
      target: byOverseerOnly,
      handle: async (ctx, input: z.infer<typeof LineInput>) => {
        const { run, person } = await working(ctx.principal)
        return await append(run, { kind, body: input.text, ...(await about(person, input)) })
      },
    })

  registry.register({
    name: 'overseer.block',
    def: defs.block,
    target: byOverseerOnly,
    handle: async (ctx, input: z.infer<typeof BlockInput>) => {
      const { run, person } = await working(ctx.principal)
      if ('item' in input) {
        const [held] = await store.overseer.entriesByIds([input.item])
        if (held?.runId !== run.id || (await store.overseer.raise(held.id)) === undefined)
          throw conflict('that is not something held that still waits')
        return { ok: true as const, item: held.id }
      }
      return await append(run, {
        kind: 'blocked',
        body: input.text,
        needs: input.text,
        why: input.why,
        options: input.options ?? null,
        state: 'open',
        ...(await about(person, input)),
      })
    },
  })

  registry.register({
    name: 'overseer.clear',
    def: defs.clear,
    target: byOverseerOnly,
    handle: async (ctx, { item }: z.infer<typeof ClearInput>) => {
      const { run } = await working(ctx.principal)
      const [entry] = await store.overseer.entriesByIds([item])
      if (entry?.runId !== run.id || (entry.kind !== 'blocked' && entry.kind !== 'held'))
        throw conflict('that is not an item of this run')
      if (entry.promptId !== null && (await promptWaits(store, entry.promptId)))
        throw conflict('its prompt is still open; the item closes with it')
      const settled = await store.overseer.settle(item, { state: 'cleared', at: nowIso() })
      if (settled === undefined) throw conflict('it is closed already')
      return { ok: true as const, item }
    },
  })

  registry.register({
    name: 'overseer.tell',
    def: defs.tell,
    target: byOverseerOnly,
    handle: async (ctx, input: z.infer<typeof TellInput>) => {
      const { person } = await working(ctx.principal)
      const told = await tell(ports, ctx.ledger, ctx.principal, person, {
        to: input.to,
        text: input.text,
        ...(input.expectReply ? { expectReply: true } : {}),
      })
      return { ok: told.every((one) => one.ok), told }
    },
  })

  registry.register({
    name: 'overseer.write',
    def: defs.write,
    target: byPersonOnly,
    handle: async (ctx, { text }: z.infer<typeof WriteInput>) =>
      await writeToOverseer(ports, ctx.ledger, personOf(ctx.principal), text),
  })

  registry.register({
    name: 'overseer.answerItem',
    def: defs.answerItem,
    target: byPersonOnly,
    handle: async (ctx, { item, answer }: z.infer<typeof AnswerItemInput>) =>
      await answerItem(ports, ctx.ledger, personOf(ctx.principal), item, answer),
  })
}

const nowIso = (): string => new Date().toISOString()

export interface OverseerLogAnswer {
  readonly runId: string
  readonly entries: readonly OverseerEntryWire[]
}

/** The calling overseer's own log, oldest first; also while it writes its handover. */
export async function overseerLog(
  store: Pick<SessionStore, 'overseer'>,
  caller: { readonly sessionId: SessionId; readonly person: UserId },
  input: z.infer<typeof OverseerLogInput>,
): Promise<OverseerLogAnswer | undefined> {
  const run = await store.overseer.openRun(caller.person)
  if (run?.sessionId !== caller.sessionId) return undefined
  const entries = await store.overseer.entries(run)
  const { since, limit = 100 } = input
  // Reading on from an entry goes forward; without one it is the newest.
  const page =
    since === undefined
      ? entries.slice(-limit)
      : entries.filter((entry) => entry.id > since).slice(0, limit)
  return { runId: run.id, entries: page.map(overseerEntryWireOf) }
}
