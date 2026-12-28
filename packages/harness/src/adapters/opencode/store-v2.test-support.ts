import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { openDatabase } from '@podium/runtime/sqlite'

/** A row OpenCode 2 writes: a message, with its parts when they are rows of their own. */
export interface Opencode2Row {
  id: string
  type: string
  at: number
  /** When the row was last written; `at` when left out. */
  updated?: number
  data: Record<string, unknown>
  parts?: { at: number; data: Record<string, unknown> }[]
}

/** The columns of OpenCode 2.6.7's store that Podium reads. */
export function seedOpencode2(
  path: string,
  sessionId: string,
  rows: readonly Opencode2Row[],
  session: { directory?: string; model?: unknown } = {},
): void {
  mkdirSync(dirname(path), { recursive: true })
  const db = openDatabase(path)
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS session_v2 (id TEXT PRIMARY KEY, parent_id TEXT, directory TEXT NOT NULL,
      title TEXT, model TEXT, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
      time_compacting INTEGER, time_archived INTEGER)`)
    db.exec(`CREATE TABLE IF NOT EXISTS session_message (id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL, type TEXT NOT NULL, seq INTEGER NOT NULL,
      time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL)`)
    db.exec(`CREATE TABLE IF NOT EXISTS session_part (message_id TEXT NOT NULL,
      session_id TEXT NOT NULL, ordinal INTEGER NOT NULL, type TEXT NOT NULL, call_id TEXT,
      time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY (message_id, ordinal))`)
    db.prepare(
      `INSERT OR IGNORE INTO session_v2 (id, directory, model, time_created, time_updated)
       VALUES (?, ?, ?, 1, 1)`,
    ).run(
      sessionId,
      session.directory ?? '/w',
      session.model ? JSON.stringify(session.model) : null,
    )
    const { last } = db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS last FROM session_message WHERE session_id = ?')
      .get(sessionId) as { last: number }
    for (const [index, row] of rows.entries()) {
      db.prepare('INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        row.id,
        sessionId,
        row.type,
        last + index + 1,
        row.at,
        row.updated ?? row.at,
        JSON.stringify(row.data),
      )
      for (const [ordinal, part] of (row.parts ?? []).entries()) {
        db.prepare('INSERT INTO session_part VALUES (?, ?, ?, ?, NULL, ?, ?, ?)').run(
          row.id,
          sessionId,
          ordinal,
          String(part.data.type),
          part.at,
          part.at,
          JSON.stringify(part.data),
        )
      }
    }
  } finally {
    db.close()
  }
}

const MODEL = { id: 'beta', providerID: 'stub', variant: 'default' }
const TOKENS = { input: 100, output: 20, reasoning: 0, cache: { read: 0, write: 0 } }

export const user = (id: string, at: number, text: string): Opencode2Row => ({
  id,
  type: 'user',
  at,
  data: { time: { created: at }, text },
})

export const assistant = (
  id: string,
  at: number,
  done: number,
  parts: Opencode2Row['parts'],
  more: Record<string, unknown> = { finish: 'stop' },
): Opencode2Row => ({
  id,
  type: 'assistant',
  at,
  updated: done,
  data: {
    time: { created: at, completed: done },
    agent: 'build',
    model: MODEL,
    content: [],
    tokens: TOKENS,
    ...more,
  },
  parts,
})

export const idle = (
  id: string,
  at: number,
  outcome: 'succeeded' | 'failed' | 'interrupted',
  error?: Record<string, unknown>,
): Opencode2Row => ({
  id,
  type: 'idle',
  at,
  data: { time: { created: at }, outcome, ...(error ? { error } : {}) },
})

export const text = (at: number, value: string) => ({ at, data: { type: 'text', text: value } })

export const shell = (at: number, command: string, output: string) => ({
  at,
  data: {
    type: 'tool',
    id: 'call_1',
    name: 'shell',
    executed: false,
    state: {
      status: 'completed',
      input: { command },
      content: [{ type: 'text', text: output }],
      metadata: { status: 'completed', truncated: false, exit: 0 },
    },
    time: { created: at, ran: at + 1, completed: at + 5 },
  },
})

/** What a model that stopped by the person's key press leaves. */
export const ABORTED = {
  finish: 'error',
  error: { type: 'aborted', message: 'Step interrupted' },
}
