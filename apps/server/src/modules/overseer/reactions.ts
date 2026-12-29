/** The overseer's reactions (POD-163): its monitors at every start, and what is blocked on its person. */
import { asSessionId, OVERSEER_ROLE, parseOverseerRowId } from '@podium/model'
import { overseerEntries, overseerRuns, sessions } from '../../migrations/schema'
import { defineReaction } from '../reactions/define'
import { blockedChanged } from './push'
import { addStartingMonitors } from './starting-monitors'

const written = (change: { readonly value?: unknown }) =>
  change.value as Readonly<Record<string, unknown>> | undefined

export const overseerStarted = defineReaction({
  id: 'overseer.started',
  description: 'Give a new overseer the monitors it starts with.',
  on: { kind: 'session', sources: [{ table: sessions, ops: ['i'] }] },
  when: (change) => {
    const value = written(change)
    return change.op !== 'remove' && (value === undefined || value.role === OVERSEER_ROLE)
  },
  key: 'record',
  maxItems: 1,
  run: async (ctx) => {
    const services = await ctx.services?.()
    const { store } = ctx
    if (!store || !services) throw new Error(`${ctx.kind} runs where a workspace's services are`)
    return await ctx.commit(
      async () => await addStartingMonitors(store, services, asSessionId(ctx.recordId)),
      'done',
    )
  },
})

export const overseerBlocked = defineReaction({
  id: 'overseer.blocked',
  description: 'Tell a person who is away what is blocked on them, and stop when nothing is.',
  on: [
    {
      kind: 'overseerEntry',
      sources: [
        {
          table: overseerEntries,
          ops: ['i', 'u'],
          columns: [overseerEntries.kind, overseerEntries.state],
        },
      ],
    },
    {
      kind: 'overseerRun',
      sources: [
        {
          table: overseerRuns,
          ops: ['u'],
          columns: [overseerRuns.handoverAskedAt, overseerRuns.endedAt],
        },
      ],
    },
  ],
  when: (change) => {
    if (change.op === 'remove') return false
    const value = written(change)
    return change.recordKind !== 'overseerEntry' || value === undefined || value.kind === 'blocked'
  },
  key: 'record',
  maxItems: 1,
  run: async (ctx) => {
    const { store } = ctx
    if (store === undefined) throw new Error(`${ctx.kind} requires a workspace`)
    const { userId, id } = parseOverseerRowId(ctx.recordId)
    const entryId = ctx.recordKind === 'overseerEntry' ? id : undefined
    return await ctx.commit(async () => await blockedChanged(store, userId, entryId), 'done')
  },
})
