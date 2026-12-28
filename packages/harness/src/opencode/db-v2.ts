import type { SqlDatabase } from '@podium/runtime/sqlite'
import type { OpencodeMessagePartRow } from '../transcript-types.js'

/**
 * OPENCODE 2's STORE, read as the rows 1.x wrote (measured, 2.6.7).
 *
 * OpenCode 2 keeps conversations in `session_v2`, `session_message` and
 * `session_part`. A store it upgraded from 1.x still holds the old `session`,
 * `message` and `part` tables, which nothing writes any more. The transcript
 * mapper, the state observer and the context reader all work on 1.x's
 * message-and-part rows, so this module gives them the same rows:
 *
 * - A `user` message holds its text itself and has no part: it becomes one text
 *   part.
 * - An `assistant` message has its parts in `session_part`, or inside its own
 *   `content` when the conversation was upgraded or imported.
 * - An `idle` message ends a turn. It becomes the `step-finish` part 1.x ended
 *   one with, or a `turn-failed` part. After an interrupt the aborted message is
 *   the end already, as on 1.x.
 * - A `shell` message is a command the person ran themselves.
 *
 * Ids are the message's own plus the part's place, so they stay the same when
 * a conversation is moved to another store.
 */

type Json = Record<string, unknown>

interface MessageRow {
  id: string
  type: string
  seq: number
  timeCreated: number
  timeUpdated: number
  data: string
}

interface PartRow {
  messageId: string
  ordinal: number
  timeCreated: number
  timeUpdated: number
  data: string
}

const READ_TYPES = "('user', 'assistant', 'idle', 'compaction', 'shell')"
const MESSAGE_COLUMNS =
  'm.id, m.type, m.seq, m.time_created AS timeCreated, m.time_updated AS timeUpdated, m.data'
const PART_COLUMNS = `p.message_id AS messageId, p.ordinal, p.time_created AS timeCreated,
  p.time_updated AS timeUpdated, p.data`

/**
 * The `session_v2` columns under the names the 1.x session query gives them. A
 * conversation nobody chose a model for has none of its own: its last reply says
 * which one OpenCode used.
 */
export const OPENCODE2_SESSION_SELECT = `SELECT s.id, s.directory, COALESCE(s.title, '') AS title,
    s.time_created AS timeCreated, COALESCE(s.model, (
      SELECT json_extract(m.data, '$.model') FROM session_message m
      WHERE m.session_id = s.id AND m.type = 'assistant' AND json_valid(m.data)
      ORDER BY m.seq DESC LIMIT 1)) AS model, s.time_updated AS timeUpdated,
    s.time_compacting AS timeCompacting,
    (SELECT COUNT(*) FROM session_message m
      WHERE m.session_id = s.id AND m.type IN ('user', 'assistant')) AS messageCount
  FROM session_v2 s`

export function hasTable(db: SqlDatabase, name: string): boolean {
  return (
    db
      .prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(name) != null
  )
}

/** Whether OpenCode 2 holds this conversation in this store. */
export function isOpencode2Session(db: SqlDatabase, sessionId: string): boolean {
  return (
    hasTable(db, 'session_v2') &&
    db.prepare('SELECT 1 AS found FROM session_v2 WHERE id = ?').get(sessionId) != null
  )
}

/**
 * When the conversation last grew, or undefined when this store does not hold
 * it. Its messages say so: an import into another store keeps their times and
 * gives the session itself a new `time_updated`.
 */
export function opencode2ConversationTime(db: SqlDatabase, sessionId: string): number | undefined {
  if (!isOpencode2Session(db, sessionId)) return undefined
  const row = db
    .prepare('SELECT MAX(time_created) AS at FROM session_message WHERE session_id = ?')
    .get(sessionId) as { at: number | null } | undefined
  return row?.at ?? 0
}

/** The conversations of its subagents, and of theirs, each after its parent. */
export function opencode2Descendants(db: SqlDatabase, sessionId: string): string[] {
  if (!hasTable(db, 'session_v2')) return []
  const rows = db
    .prepare(
      `WITH RECURSIVE below (id, depth) AS (
         SELECT id, 1 FROM session_v2 WHERE parent_id = ?
         UNION SELECT s.id, below.depth + 1 FROM session_v2 s JOIN below ON s.parent_id = below.id
         WHERE below.depth < 50)
       SELECT id FROM below ORDER BY depth, id`,
    )
    .all(sessionId) as { id: string }[]
  return [...new Set(rows.map((row) => row.id))]
}

/** The rows that changed after a cursor, in the cursor's order (time, then id). */
export function loadOpencode2MessageParts(
  db: SqlDatabase,
  sessionId: string,
  sinceTimeUpdated: number,
  sincePartId: string | undefined,
): OpencodeMessagePartRow[] {
  const messages = db
    .prepare(
      `SELECT ${MESSAGE_COLUMNS} FROM session_message m
       WHERE m.session_id = ? AND m.type IN ${READ_TYPES}
         AND (m.time_updated >= ? OR EXISTS (
           SELECT 1 FROM session_part p
           WHERE p.session_id = m.session_id AND p.message_id = m.id AND p.time_updated >= ?))
       ORDER BY m.seq`,
    )
    .all(sessionId, sinceTimeUpdated, sinceTimeUpdated) as MessageRow[]
  const partsOf = db.prepare(
    `SELECT ${PART_COLUMNS} FROM session_part p
     WHERE p.session_id = ? AND p.message_id = ? ORDER BY p.ordinal`,
  )
  const rows = messages
    .flatMap((message) =>
      messageRows(
        db,
        sessionId,
        message,
        message.type === 'assistant' ? (partsOf.all(sessionId, message.id) as PartRow[]) : [],
      ),
    )
    .filter(
      (row) =>
        row.timeUpdated > sinceTimeUpdated ||
        (sincePartId !== undefined &&
          row.timeUpdated === sinceTimeUpdated &&
          row.partId > sincePartId),
    )
    .sort(
      (a, b) =>
        a.timeUpdated - b.timeUpdated || (a.partId < b.partId ? -1 : a.partId > b.partId ? 1 : 0),
    )
  return withStepStarts(rows)
}

/** The conversation's last rows, oldest first; a negative limit reads all of it. */
export function loadOpencode2TranscriptTail(
  db: SqlDatabase,
  sessionId: string,
  maxParts: number,
): OpencodeMessagePartRow[] {
  const messages = db
    .prepare(
      `SELECT ${MESSAGE_COLUMNS} FROM session_message m
       WHERE m.session_id = ? AND m.type IN ${READ_TYPES}
       ORDER BY m.seq DESC LIMIT ?`,
    )
    .all(sessionId, maxParts) as MessageRow[]
  const parts = db
    .prepare(
      `SELECT ${PART_COLUMNS} FROM session_part p
       JOIN session_message m ON m.id = p.message_id
       WHERE p.session_id = ?
       ORDER BY m.seq DESC, p.ordinal DESC LIMIT ?`,
    )
    .all(sessionId, maxParts) as PartRow[]
  const partsByMessage = new Map<string, PartRow[]>()
  for (const part of parts.reverse()) {
    const known = partsByMessage.get(part.messageId)
    if (known) known.push(part)
    else partsByMessage.set(part.messageId, [part])
  }
  const rows = messages
    .reverse()
    .flatMap((message) => messageRows(db, sessionId, message, partsByMessage.get(message.id) ?? []))
  return withStepStarts(maxParts < 0 ? rows : rows.slice(-maxParts))
}

function messageRows(
  db: SqlDatabase,
  sessionId: string,
  message: MessageRow,
  parts: readonly PartRow[],
): OpencodeMessagePartRow[] {
  const { content, text, files: _files, ...info } = parse(message.data)
  const at = message.timeCreated
  const completed = numberOf(record(info.time)?.completed)
  const row = (
    partId: string,
    timeCreated: number,
    timeUpdated: number,
    messageData: Json,
    partData: Json,
  ): OpencodeMessagePartRow => ({
    messageId: message.id,
    partId,
    sessionId,
    timeCreated,
    timeUpdated,
    messageData: JSON.stringify(messageData),
    partData: JSON.stringify(partData),
  })
  const place = (ordinal: number): string => `${message.id}:${String(ordinal).padStart(4, '0')}`
  // Sorts after every part, so an end in the same millisecond is still read last.
  const end = `turn-end:${message.id}`

  switch (message.type) {
    case 'user':
      return [
        row(
          place(0),
          at,
          at,
          { role: 'user', time: info.time },
          { type: 'text', text: text ?? '' },
        ),
      ]
    case 'assistant': {
      const aborted = record(info.error)?.type === 'aborted'
      const messageData: Json = {
        ...info,
        role: 'assistant',
        ...(aborted ? { error: { name: 'MessageAborted' } } : {}),
      }
      const stored = parts.length
        ? parts.map((part) => ({ ...part, value: parse(part.data) }))
        : (Array.isArray(content) ? content : []).map((value: unknown, ordinal) => {
            const part = record(value) ?? {}
            const time = record(part.time)
            const created = numberOf(time?.created) ?? at
            const timeUpdated = numberOf(time?.completed) ?? created
            return { ordinal, value: part, timeCreated: created, timeUpdated }
          })
      const provider = record(info.model)?.providerID
      const rows = stored.map((part, index) =>
        row(
          place(part.ordinal),
          part.timeCreated,
          // How the message ended is written after its last part: that part is
          // read once more then, for the reply's mark and the tokens it used.
          index === stored.length - 1
            ? Math.max(part.timeUpdated, completed ?? 0)
            : part.timeUpdated,
          messageData,
          partAsV1(part.value, provider),
        ),
      )
      if (aborted) {
        const ended = completed ?? message.timeUpdated
        rows.push(row(end, ended, ended, messageData, { type: 'interrupt' }))
      }
      return rows
    }
    case 'idle': {
      if (info.outcome === 'interrupted') {
        if (endsAbortedMessage(db, sessionId, message.seq)) return []
        const messageData = { role: 'idle', error: { name: 'MessageAborted' } }
        return [row(end, at, at, messageData, { type: 'interrupt' })]
      }
      const partData =
        info.outcome === 'failed'
          ? { type: 'turn-failed', error: record(info.error) ?? {} }
          : { type: 'step-finish', reason: 'stop' }
      return [row(end, at, at, { role: 'idle' }, partData)]
    }
    case 'compaction':
      return info.status === 'failed'
        ? []
        : [
            row(
              place(0),
              at,
              at,
              { role: 'system', type: 'compaction', time: info.time },
              { type: 'compaction' },
            ),
          ]
    case 'shell': {
      const output = record(info.output)
      const running = info.status === 'running'
      const partData = {
        type: 'tool',
        tool: 'bash',
        callID: info.shellID,
        state: {
          status: running ? 'running' : info.exit === 0 ? 'completed' : 'error',
          input: { command: info.command },
          ...(typeof output?.output === 'string' ? { output: output.output } : {}),
          metadata: { truncated: output?.truncated === true },
          time: { start: at, end: completed },
        },
      }
      return [row(place(0), at, completed ?? at, { role: 'user', time: info.time }, partData)]
    }
    default:
      return []
  }
}

/** Whether the turn this interrupt ended already has an aborted message to show for it. */
function endsAbortedMessage(db: SqlDatabase, sessionId: string, seq: number): boolean {
  const before = db
    .prepare(
      `SELECT type, data FROM session_message
       WHERE session_id = ? AND seq < ? AND type IN ('user', 'assistant', 'idle')
       ORDER BY seq DESC LIMIT 1`,
    )
    .get(sessionId, seq) as { type: string; data: string } | undefined
  return before?.type === 'assistant' && record(parse(before.data).error)?.type === 'aborted'
}

/** A stored part in 1.x's shape. A thought's `native` provider data is left out. */
function partAsV1(part: Json, provider: unknown): Json {
  const time = record(part.time)
  if (part.type === 'reasoning') {
    return {
      type: 'reasoning',
      text: part.text,
      time: { start: time?.created, end: time?.completed },
      // These two return a summary of the thought, which 1.x marked this way.
      ...(provider === 'openai' || provider === 'anthropic'
        ? { metadata: { [provider]: {} } }
        : {}),
    }
  }
  if (part.type !== 'tool') return part
  const state = record(part.state) ?? {}
  const output = Array.isArray(state.content)
    ? state.content
        .map((piece: unknown) => record(piece)?.text)
        .filter((text) => typeof text === 'string')
    : []
  const error = record(state.error)?.message ?? state.error
  return {
    type: 'tool',
    // 2.x renamed 1.x's `bash`.
    tool: part.name === 'shell' ? 'bash' : part.name,
    callID: part.id,
    state: {
      status: state.status === 'streaming' ? 'pending' : state.status,
      input: state.input,
      ...(output.length ? { output: output.join('\n') } : {}),
      ...(error !== undefined ? { error } : {}),
      ...(state.metadata !== undefined ? { metadata: state.metadata } : {}),
      time: { start: time?.ran ?? time?.created, end: time?.completed },
    },
  }
}

/** 1.x opens a step with a part of its own, which groups the tools of one message. */
function withStepStarts(rows: OpencodeMessagePartRow[]): OpencodeMessagePartRow[] {
  const opened = new Set<string>()
  return rows.flatMap((row) => {
    if (opened.has(row.messageId) || parse(row.partData).type !== 'tool') return [row]
    opened.add(row.messageId)
    const start = { ...row, partId: `${row.messageId}:step`, partData: '{"type":"step-start"}' }
    return [start, row]
  })
}

function parse(raw: string): Json {
  try {
    return record(JSON.parse(raw)) ?? {}
  } catch {
    return {}
  }
}

function record(value: unknown): Json | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Json)
    : undefined
}

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
