/**
 * RULES FROM REPEATED CORRECTIONS ON A REAL STORE (POD-8), on the run's engine: what counts, when
 * it is proposed, who sees it, and that a dismissed one stays away.
 */
import { asRepoId, asSessionId, asUserId, RULE_PROPOSALS, type UserId } from '@podium/model'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  CORRECTION_INSTRUCTIONS,
  type CorrectionInput,
  RuleCorrectionsService,
} from '../modules/person-memory/corrections'
import type { SessionStore } from '../store'
import { openTestStore } from '../test-support/open-test-store'
import type { SessionRow } from './types'

const ALICE = asUserId('user:alice')
const BOB = asUserId('user:bob')
const APP = asRepoId('repo-app')
const SITE = asRepoId('repo-site')
const TABS = 'Indent with tabs in every file.'

let store: SessionStore
let sessions: Map<string, SessionRow>
let silent: Set<string>
let on: boolean
let corrections: RuleCorrectionsService
let clock: number

/** A session of `owner` in a project's folder, which is where its project is read from. */
const session = (id: string, owner: UserId | undefined, repo = 'repo-app', more: object = {}) => {
  sessions.set(id, { id, ownerUserId: owner, cwd: repo, agentKind: 'codex', ...more } as never)
  return id
}
const record = (id: string, input: CorrectionInput | string) =>
  corrections.record(asSessionId(id), typeof input === 'string' ? { text: input } : input)
/** The same correction in this many sessions; the id it has. */
async function repeat(text: string, times: number, owner = ALICE, repo = 'repo-app') {
  let id = ''
  for (let i = 0; i < times; i++) {
    const name = session(`${repo}-${owner}-${text}-${i}`, owner, repo)
    id = (await record(name, { text, fresh: true })).correction?.id ?? ''
  }
  return id
}
const proposed = async (owner = ALICE) =>
  (await corrections.of(owner)).filter((c) => c.proposed).map((c) => c.text)

beforeEach(async () => {
  store = await openTestStore(':memory:')
  sessions = new Map()
  silent = new Set()
  on = true
  clock = Date.parse('2026-12-28T10:00:00.000Z')
  corrections = new RuleCorrectionsService({
    rows: store.ruleCorrections,
    sessions: { loadSession: async (id) => sessions.get(id) },
    settingsOf: async () => ({ ruleProposals: on }),
    projectOf: async ({ cwd }) => (cwd.startsWith('repo') ? asRepoId(cwd) : undefined),
    personInputAt: async (id) => (silent.has(id) ? 0 : 1),
    now: () => (clock += 1000),
  })
})
afterEach(async () => await store.close())

it('proposes a rule after the same correction in enough sessions of one project', async () => {
  const one = session('one', ALICE)
  expect((await record(one, TABS)).outcome).toBe('recorded')
  // The same session counts once, however often it is said there.
  expect((await record(one, 'indent with TABS, in every file')).outcome).toBe('counted')
  await record(session('two', ALICE), TABS)
  // Another project, and another person, count for themselves.
  await record(session('three', ALICE, 'repo-site'), TABS)
  await record(session('four', BOB), TABS)
  expect(await proposed()).toEqual([])
  await record(session('five', ALICE), TABS)
  expect(await proposed()).toEqual([TABS])
  expect((await corrections.of(ALICE)).map((c) => [c.repoId, c.sessions.length])).toEqual([
    [APP, RULE_PROPOSALS.sessions],
    [SITE, 1],
  ])
  expect((await corrections.of(BOB)).map((c) => c.sessions.map((s) => s.sessionId))).toEqual([
    ['four'],
  ])
})

it('asks before it records one that is only alike, and names this person and project alone', async () => {
  const { correction } = await record(session('one', ALICE), TABS)
  await record(session('bob', BOB), 'Indent every file with four spaces.')
  await record(session('site', ALICE, 'repo-site'), 'Indent every file with two spaces.')
  const two = session('two', ALICE)
  const asked = await record(two, 'Please indent files with tabs.')
  expect(asked).toEqual({
    outcome: 'alike',
    correction: null,
    alike: [{ id: correction?.id, text: TABS }],
  })
  expect(await corrections.of(ALICE)).toHaveLength(2)
  expect((await record(two, { same: correction?.id })).outcome).toBe('counted')
  const fresh = await record(two, { text: 'Please indent files with tabs.', fresh: true })
  expect(fresh.outcome).toBe('recorded')
  await expect(record(session('bob2', BOB), { same: correction?.id })).rejects.toThrow(
    /has no correction/,
  )
})

it('never brings back a dismissed rule, said in the same words or as the same one', async () => {
  const id = await repeat(TABS, 3)
  await corrections.settle(ALICE, id, 'dismissed')
  expect(await corrections.of(ALICE)).toEqual([])
  await repeat(TABS, 5)
  const later = session('later', ALICE)
  expect((await record(later, 'Indent files with tabs.')).alike.map((c) => c.id)).toEqual([id])
  expect((await record(later, { same: id })).outcome).toBe('settled')
  expect(await corrections.of(ALICE)).toEqual([])
  await expect(corrections.settle(ALICE, id, 'written')).rejects.toThrow(/decided already/)
})

it('lets only its person settle or delete one', async () => {
  const id = await repeat(TABS, 3)
  await expect(corrections.settle(BOB, id, 'dismissed')).rejects.toThrow()
  await expect(corrections.remove(BOB, id)).rejects.toThrow()
  expect(await proposed()).toEqual([TABS])
  await corrections.remove(ALICE, id)
  expect(await store.ruleCorrections.of(ALICE)).toEqual([])
})

it('records nothing without the person, a project, or their wish', async () => {
  silent.add('delegate')
  const delegate = session('delegate', ALICE, 'repo-app', { spawnedBy: 'session:one' })
  await expect(record(delegate, TABS)).rejects.toThrow(/written nothing in this session/)
  await expect(record(session('nobody', undefined), TABS)).rejects.toThrow(/no person/)
  await expect(record(session('home', ALICE, '/home'), TABS)).rejects.toThrow(/no project/)
  on = false
  await expect(record(session('off', ALICE), TABS)).rejects.toThrow(/does not have/)
  expect(await store.ruleCorrections.of(ALICE)).toEqual([])
})

it('keeps a rule to one visible line, without a secret', async () => {
  const at = session('one', ALICE)
  const hidden = `Use\u202E tabs\n\n# Heading\u200B \u{E0041}now.`
  expect((await record(at, hidden)).correction?.text).toBe('Use tabs # Heading now.')
  await expect(record(at, 'x'.repeat(RULE_PROPOSALS.maxCharacters + 1))).rejects.toThrow(/at most/)
  await expect(record(at, 'The password: hunter2hunter2')).rejects.toThrow(/credential/)
  await expect(record(at, '\u200B')).rejects.toThrow(/needs words/)
})

it('stops a session that records without end', async () => {
  const at = session('one', ALICE)
  for (let i = 0; i < RULE_PROPOSALS.perSession; i++)
    await record(at, { text: `Rule number${i}`, fresh: true })
  await expect(record(at, { text: 'One more', fresh: true })).rejects.toThrow(/the most it may/)
})

it('instructs only a session its person may write in', async () => {
  const told = async (id: string) =>
    (await corrections.instructionsFor(asSessionId(id))) === CORRECTION_INSTRUCTIONS
  for (const id of ['mine', 'started', 'delegate', 'joined', 'shell', 'home'])
    if (id !== 'joined') silent.add(id)
  session('mine', ALICE, 'repo-app', { spawnedBy: 'user' })
  session('started', ALICE, 'repo-app', { spawnedBy: 'issue:iss_1' })
  session('delegate', ALICE, 'repo-app', { spawnedBy: 'session:mine' })
  session('joined', ALICE, 'repo-app', { spawnedBy: 'session:mine' })
  session('shell', ALICE, 'repo-app', { agentKind: 'shell' })
  session('home', ALICE, '/home')
  const heard = async () => {
    const out: string[] = []
    for (const id of sessions.keys()) if (await told(id)) out.push(id)
    return out
  }
  expect(await heard()).toEqual(['mine', 'started', 'joined'])
  on = false
  expect(await heard()).toEqual([])
})
