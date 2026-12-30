/**
 * THE OVERSEER'S LIST IS WHOLE (POD-154): every command the relay serves an agent has a row, and
 * every row names a command. What a row does to a real call is `overseer-rights.test.ts`.
 */
import { asUserId } from '@podium/model'
import { describe, expect, it } from 'vitest'
import { issueRegistry } from '../issues/registry'
import { RELAY_ALLOWED } from '../issues/relay-gate'
import { lockRegistry } from '../lock/registry'
import { WORKFLOW_QUERIES } from '../workflows/queries'
import { WORKFLOW_COMMANDS } from '../workflows/registry'
import { OVERSEER_RULES, OVERSEER_RUN_OVER, overseerRefusal } from './overseer-rules'

/** The routers the relay opens whole, by their registries. */
const WHOLE: Readonly<Record<string, readonly string[]>> = {
  issues: Object.keys(issueRegistry.defs),
  lock: Object.keys(lockRegistry.defs),
  workflows: [...Object.keys(WORKFLOW_COMMANDS), ...Object.keys(WORKFLOW_QUERIES)],
}
/** Sync commands an allowed relay call submits for its caller, each checked at the entry point. */
const INNER = [
  'mail.awaitObserved',
  'mail.inboxConsume',
  'mail.pendingReminders',
  'mail.reply',
  'mail.send',
  'mail.spawnAgent',
  'records.session.edit',
]

const served = Object.entries(RELAY_ALLOWED).flatMap(([router, procs]) =>
  [...(procs ?? WHOLE[router] ?? [])].map((proc) => `${router}.${proc}`),
)

const on = {
  scope: { kind: 'oversight' as const, userId: asUserId('usr_me') },
  overseer: true as const,
}
const over = { scope: { kind: 'none' as const }, overseer: true as const }

describe('the overseer’s list', () => {
  it('has a row for every command the relay serves, and no other', () => {
    expect([...OVERSEER_RULES.keys()].sort()).toEqual([...new Set([...served, ...INNER])].sort())
  })

  it('refuses a command it does not name', () => {
    expect(overseerRefusal(on, 'issues.brandNew', {})).toContain('may not use')
  })

  it('says nothing about any other agent', () => {
    expect(overseerRefusal({ scope: { kind: 'none' } }, 'issues.close', {})).toBeUndefined()
  })

  it('leaves reads and the handover once the run is over', () => {
    const open = [...OVERSEER_RULES.keys()].filter((name) => !overseerRefusal(over, name, {}))
    expect(open).toContain('overseer.handover')
    expect(open).toContain('issues.get')
    for (const name of ['sessions.read', 'sessions.sendText', 'mail.send', 'issues.addComment'])
      expect(overseerRefusal(over, name, {})).toBe(OVERSEER_RUN_OVER)
  })

  it('changes a task’s stage and nothing else of it', () => {
    const update = (patch: object) => overseerRefusal(on, 'issues.update', { id: 'x', patch })
    expect(update({ stage: 'review' })).toBeUndefined()
    for (const patch of [
      { stage: 'done' },
      { stage: 'proposed' },
      { stage: 'review', title: 'Mine' },
      { ownerUserId: 'usr_other' },
      { archived: true },
    ])
      expect(update(patch)).toBeDefined()
  })

  it('stops a session and edits none; starts a task and runs nothing else', () => {
    const edit = (patch: object) => overseerRefusal(on, 'records.session.edit', { patch })
    expect(edit({ desired: 'stopped' })).toBeUndefined()
    expect(edit({ desired: 'running' })).toBeDefined()
    expect(edit({ desired: 'stopped', role: null })).toBeDefined()
    const create = (kind: string) => overseerRefusal(on, 'effects.create', { kind })
    expect(create('issue.begin')).toBeUndefined()
    for (const kind of ['session.launch', 'issue.merge', 'session.answer'])
      expect(create(kind)).toBeDefined()
  })

  it('starts agents on tasks that exist', () => {
    const spawn = (input: object) => overseerRefusal(on, 'mail.spawnAgent', input)
    expect(spawn({ issue: 'POD-1', prompt: 'go' })).toBeUndefined()
    expect(spawn({ prompt: 'go' })).toBeDefined()
    expect(spawn({ issue: 'POD-1', newTitle: 'More work', prompt: 'go' })).toBeDefined()
    // A sandbox costs money.
    expect(spawn({ issue: 'POD-1', prompt: 'go', cloud: { sandbox: 'own' } })).toBeDefined()
  })
})
