import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '@podium/runtime/sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentStateEvent } from '../../agent-state/types.js'
import { testAccount } from '../../driver/testing/harness-context.js'
import {
  listOpencodeSessions,
  loadOpencodeMessageParts,
  loadOpencodeTranscriptTail,
  openOpencodeDbFile,
} from '../../opencode/db.js'
import { stampOpencodeItems } from '../../store/sources/sqlite.js'
import { opencodeConversationFile } from './conversation-store.js'
import { observeOpencodeState, opencodeStateProvider } from './state.js'
import {
  ABORTED,
  assistant,
  idle,
  type Opencode2Row,
  seedOpencode2,
  shell,
  text,
  user,
} from './store-v2.test-support.js'

const SESSION = 'ses_two'
let home: string
let data: string
let store: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'podium-opencode2-store-'))
  // A Podium home: the account's variable, not HOME, says where the store is.
  data = join(home, 'podium', 'data')
  store = join(data, 'opencode', 'opencode.db')
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const TURN: Opencode2Row[] = [
  user('msg_1', 100, 'list it'),
  assistant('msg_2', 110, 150, [text(120, 'Running it.'), shell(130, 'ls', 'a.txt')], {
    finish: 'tool-calls',
  }),
  assistant('msg_3', 160, 190, [
    {
      at: 170,
      data: { type: 'reasoning', text: 'hm', native: {}, time: { created: 165, completed: 170 } },
    },
    text(180, 'There is one file.'),
  ]),
  idle('msg_4', 191, 'succeeded'),
]

function read<T>(run: (db: NonNullable<ReturnType<typeof openOpencodeDbFile>>) => T): T {
  const db = openOpencodeDbFile(store)
  if (!db) throw new Error('no store')
  try {
    return run(db)
  } finally {
    db.close()
  }
}
const items = () =>
  read((db) => stampOpencodeItems(loadOpencodeTranscriptTail(db, SESSION), SESSION))

describe('OpenCode 2 conversations', () => {
  it('reads a turn as the chat shows it', () => {
    seedOpencode2(store, SESSION, TURN)
    expect(items().map((i) => [i.role, i.toolName, i.toolResult ?? i.text, i.answer])).toEqual([
      ['user', undefined, 'list it', undefined],
      ['assistant', undefined, 'Running it.', undefined],
      ['tool', 'bash', 'bash', undefined],
      ['tool', 'bash', 'a.txt', undefined],
      ['thinking', undefined, 'hm', undefined],
      ['assistant', undefined, 'There is one file.', true],
    ])
    expect(items()[2]).toMatchObject({
      toolExecution: { kind: 'commands', inputs: [{ text: 'ls' }] },
      toolUseId: 'call_1',
    })
  })

  it('reads the content an import or upgrade keeps inside the message, under the same ids', () => {
    seedOpencode2(store, SESSION, TURN)
    const native = items().map((item) => item.id)
    rmSync(store)
    seedOpencode2(
      store,
      SESSION,
      TURN.map(({ parts, ...row }) => ({
        ...row,
        data: parts ? { ...row.data, content: parts.map((part) => part.data) } : row.data,
      })),
    )
    expect(items().map((item) => item.id)).toEqual(native)
  })

  it('gives every later change once, whatever the cursor', () => {
    seedOpencode2(store, SESSION, TURN)
    read((db) => {
      const all = loadOpencodeMessageParts(db, SESSION)
      const seen = all.filter((row) => !row.partId.endsWith(':step'))
      for (const [index, row] of seen.entries()) {
        const later = loadOpencodeMessageParts(db, SESSION, row.timeUpdated, row.partId)
        expect(later.filter((next) => !next.partId.endsWith(':step'))).toEqual(
          seen.slice(index + 1),
        )
      }
    })
  })

  it('prefers the new tables over the frozen ones, and keeps what only those have', () => {
    seedOpencode2(store, SESSION, TURN)
    const db = openDatabase(store)
    db.exec(`CREATE TABLE session (id TEXT, directory TEXT, title TEXT, model TEXT,
      time_created INTEGER, time_updated INTEGER, time_compacting INTEGER, time_archived INTEGER)`)
    db.exec('CREATE TABLE message (id TEXT, session_id TEXT)')
    for (const id of [SESSION, 'ses_old'])
      db.prepare("INSERT INTO session VALUES (?, '/w', 'old', NULL, 1, 1, NULL, NULL)").run(id)
    db.close()
    expect(read(listOpencodeSessions).map((s) => [s.id, s.title, s.messageCount])).toEqual([
      [SESSION, '', 3],
      ['ses_old', 'old', 0],
    ])
  })

  it('knows the newer copy by its messages', async () => {
    seedOpencode2(store, SESSION, TURN)
    const grew = (resumeValue: string) =>
      opencodeConversationFile.store?.lastGrew({ stateDir: join(data, 'opencode'), resumeValue })
    expect(await grew(SESSION)).toBe(191)
    expect(await grew('ses_other')).toBeUndefined()
  })
})

describe('OpenCode 2 activity', () => {
  /** What the observer says of rows written while it runs, or before it when `first`. */
  async function observe(rows: Opencode2Row[], first = false) {
    const events: AgentStateEvent[] = []
    const texts: string[] = []
    const models: unknown[] = []
    if (first) seedOpencode2(store, SESSION, rows)
    const observer = observeOpencodeState({
      cwd: '/w',
      homeDir: home,
      env: { XDG_DATA_HOME: data },
      resumeValue: SESSION,
      exactSession: true,
      startedAtMs: 1,
      pollMs: 5,
      loadSource: () => import('../../store/sources/sqlite.js'),
      onEvents: (found) => events.push(...found),
      onModel: (...model) => models.push(model),
      onTranscriptItems: (found) => texts.push(...found.map((item) => item.text)),
    })
    try {
      if (!first) {
        await new Promise((resolve) => setTimeout(resolve, 30))
        // Another conversation in the same folder is never taken for this one.
        seedOpencode2(store, 'ses_neighbour', [user('msg_n', 50, 'not ours')])
        await new Promise((resolve) => setTimeout(resolve, 30))
        seedOpencode2(store, SESSION, rows)
      }
      const ends = ['turn_completed', 'turn_failed']
      for (let i = 0; i < 400 && !events.some((event) => ends.includes(event.kind)); i++)
        await new Promise((resolve) => setTimeout(resolve, 5))
      await new Promise((resolve) => setTimeout(resolve, 30))
    } finally {
      observer.stop()
    }
    return { events, texts, models }
  }

  it('follows a session whose store is made after the observer starts', async () => {
    const { events, texts, models } = await observe(TURN)
    expect(events.map((event) => event.kind)).toEqual([
      'prompt_submitted',
      'activity',
      'activity',
      'activity',
      'turn_completed',
    ])
    expect(events.at(-1)).toMatchObject({
      verdict: { kind: 'done', summary: 'There is one file.' },
    })
    expect(texts).not.toContain('not ours')
    // Nobody chose a model, so the reply says which one ran, and no effort.
    expect(models).toEqual([['stub/beta', undefined]])
  })

  it('says why a turn failed', async () => {
    const error = { type: 'provider.auth', message: 'User not found.', status: 401 }
    const { events } = await observe([
      user('msg_1', 100, 'hi'),
      assistant('msg_2', 110, 120, [], { finish: 'error', error }),
      idle('msg_3', 121, 'failed', error),
    ])
    expect(events.at(-1)).toMatchObject({
      kind: 'turn_failed',
      errorClass: 'provider.auth',
      detail: 'User not found.',
    })
  })

  it.each([
    ['with the message it cut off', [assistant('msg_2', 110, 120, [text(115, 'par')], ABORTED)]],
    ['before any reply', []],
  ])('reports one interrupt %s', async (_name, reply) => {
    const { events, texts } = await observe([
      user('msg_1', 100, 'hi'),
      ...reply,
      idle('msg_3', 121, 'interrupted'),
    ])
    const ends = events.filter((event) => event.kind === 'turn_completed')
    expect(ends).toMatchObject([{ verdict: { kind: 'interrupted' } }])
    expect(texts.filter((said) => said.includes('interrupted'))).toHaveLength(1)
  })

  it('does not call a command the person ran themselves the agent working', async () => {
    seedOpencode2(store, SESSION, [
      {
        id: 'msg_5',
        type: 'shell',
        at: 200,
        data: {
          time: { created: 200, completed: 210 },
          shellID: 'sh_1',
          command: 'pwd',
          status: 'exited',
          exit: 0,
          output: { output: '/w', cursor: 2, size: 2, truncated: false },
        },
      },
    ])
    const { events } = await observe([...TURN], true)
    expect(events.at(-1)?.kind).toBe('turn_completed')
    expect(items().map((item) => item.toolResult)).toContain('/w')
  })

  it('restores the last answer from the account’s own data folder', async () => {
    seedOpencode2(store, SESSION, TURN)
    const boot = await opencodeStateProvider.bootEvents?.({
      cwd: '/w',
      resumeValue: SESSION,
      account: testAccount('opencode', home, { HOME: home, XDG_DATA_HOME: data }),
    })
    expect(boot).toMatchObject([
      { kind: 'turn_completed', verdict: { summary: 'There is one file.' } },
    ])
  })
})
