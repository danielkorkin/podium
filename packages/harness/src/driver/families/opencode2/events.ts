import {
  opencode2AssistantInfo,
  opencode2PartAsV1,
  opencode2PartId,
  opencode2ShellAsV1,
  opencode2StepStartId,
  record,
} from '../../../opencode/parts-v2.js'
import type { OpencodeEvent, OpencodePermissionReply } from '../opencode/protocol.js'
import { formToQuestion, type Opencode2Form } from './forms.js'

type Json = Record<string, unknown>

/** One frame of `/api/event`. */
interface NativeEvent {
  id?: string
  type?: string
  created?: number
  data?: Json
}

/** An assistant message being written: its own facts, and its parts in place. */
interface OpenMessage {
  info: Json
  keys: string[]
  parts: Map<string, Json>
  stepOpened: boolean
}

export interface Opencode2EventPorts {
  open(signal: AbortSignal): Promise<Response>
  /** One stored message, whose content is written as it streams. */
  message(sessionID: string, messageID: string): Promise<Json | undefined>
  /** A prompt entered (`admitted`) or left OpenCode's inbox. */
  remember(sessionID: string, messageID: string, admitted: boolean): void
  onContextPayload?(payload: unknown): void
}

/**
 * `/api/event` as the events the shared OpenCode runtime reads.
 *
 * A live event names a text or a thought by its number among its own kind, and a
 * tool by its call. The store names every part by its place in the message, which
 * is the order the parts started in (measured, 2.6.7). So this keeps each open
 * message's parts in that order. A message whose start this stream did not see,
 * as after a reconnect, is read from the server first.
 */
export async function* opencode2Events(
  ports: Opencode2EventPorts,
  signal: AbortSignal,
): AsyncIterable<OpencodeEvent> {
  const response = await ports.open(signal)
  const reader = response.body?.getReader()
  if (!reader) return
  const open = new Map<string, OpenMessage>()
  /** The message each running `!command` is, by the shell's own id. */
  const shells = new Map<string, string>()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (!signal.aborted) {
      const next = await reader.read()
      if (next.done) return
      buffer += decoder.decode(next.value, { stream: true })
      for (;;) {
        const end = buffer.indexOf('\n\n')
        if (end < 0) break
        const frame = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        const line = frame.split('\n').find((candidate) => candidate.startsWith('data:'))
        if (!line) continue
        let raw: NativeEvent
        try {
          raw = JSON.parse(line.slice(5).trimStart()) as NativeEvent
        } catch {
          continue
        }
        ports.onContextPayload?.(raw)
        if (!raw || typeof raw !== 'object') continue
        const id = raw.id ?? `opencode2-${crypto.randomUUID()}`
        const lifecycle = lifecycleEvent(ports, id, raw)
        if (lifecycle) yield lifecycle
        else if (raw.type?.startsWith('session.shell.')) yield* shellEvents(shells, id, raw)
        else yield* contentEvents(ports, open, id, raw)
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

/** Prompts, turns and asks: one event in, at most one out. */
function lifecycleEvent(
  ports: Opencode2EventPorts,
  id: string,
  raw: NativeEvent,
): OpencodeEvent | undefined {
  const data = raw.data ?? {}
  const sessionID = typeof data.sessionID === 'string' ? data.sessionID : undefined

  if (raw.type === 'form.created') {
    const form = data.form as Opencode2Form | undefined
    return form ? { id, type: 'question.asked', properties: formToQuestion(form) } : undefined
  }
  if (raw.type === 'permission.asked') {
    const permission = (data.request ?? data) as Json
    if (typeof permission.sessionID !== 'string') return undefined
    return {
      id,
      type: 'permission.asked',
      properties: {
        id: String(permission.id),
        sessionID: permission.sessionID,
        permission: String(permission.action),
        patterns: Array.isArray(permission.resources) ? permission.resources.map(String) : [],
        metadata: (permission.metadata ?? {}) as Json,
        always: Array.isArray(permission.save) ? permission.save.map(String) : [],
      },
    }
  }
  if (!sessionID) return undefined

  switch (raw.type) {
    case 'session.next.prompt.admitted':
    case 'session.inbox.enqueued':
    case 'session.next.prompted':
    case 'session.inbox.delivered': {
      const messageID = data.messageID ?? data.inboxID
      if (typeof messageID !== 'string' || !messageID) return undefined
      const admitted =
        raw.type === 'session.next.prompt.admitted' || raw.type === 'session.inbox.enqueued'
      ports.remember(sessionID, messageID, admitted)
      return {
        id,
        type: admitted ? 'prompt.admitted' : 'prompt.promoted',
        properties: { sessionID, messageID },
      }
    }
    case 'session.inbox.cancelled':
      ports.remember(sessionID, String(data.inboxID), false)
      return undefined
    case 'form.replied':
      return {
        id,
        type: 'question.replied',
        properties: { sessionID, requestID: String(data.id), answers: [] },
      }
    case 'form.cancelled':
      return {
        id,
        type: 'question.rejected',
        properties: { sessionID, requestID: String(data.id) },
      }
    case 'permission.replied':
      return {
        id,
        type: 'permission.replied',
        properties: {
          sessionID,
          requestID: String(data.id ?? data.requestID),
          reply: String(data.reply) as OpencodePermissionReply,
        },
      }
    case 'session.execution.started':
      return { id, type: 'session.status', properties: { sessionID, status: { type: 'busy' } } }
    case 'session.execution.succeeded':
      return { id, type: 'session.idle', properties: { sessionID } }
    case 'session.execution.failed':
      return {
        id,
        type: 'session.error',
        properties: { sessionID, error: data.error ?? data },
      }
    case 'session.execution.interrupted':
      return {
        id,
        type: 'session.error',
        properties: { sessionID, error: { name: 'MessageAborted', ...data } },
      }
    case 'session.compaction.ended':
      return { id, type: 'session.compacted', properties: { sessionID } }
    default:
      return undefined
  }
}

/**
 * A command the person ran (POD-119, measured on 2.7.0). `started` carries the
 * message's id under the event prefix (`evt_x` for `msg_x`); `ended` names only
 * the shell, so one whose start this stream missed is left to the history.
 */
function* shellEvents(
  shells: Map<string, string>,
  id: string,
  raw: NativeEvent,
): Iterable<OpencodeEvent> {
  const sessionID = raw.data?.sessionID
  const shell = record(raw.data?.shell)
  if (typeof sessionID !== 'string' || typeof shell?.id !== 'string') return
  if (raw.type === 'session.shell.started') shells.set(shell.id, id.replace(/^evt_/, 'msg_'))
  const messageID = shells.get(shell.id)
  if (!messageID) return
  if (raw.type === 'session.shell.ended') shells.delete(shell.id)
  const time = record(shell.time)
  const row = {
    ...shell,
    shellID: shell.id,
    output: raw.data?.output,
    time: { created: time?.started, completed: time?.completed },
  }
  yield {
    id,
    type: 'message.updated',
    properties: {
      sessionID,
      info: opencode2MessageInfo(sessionID, { id: messageID, time: row.time }, 'user'),
    },
  }
  yield {
    id,
    type: 'message.part.updated',
    properties: {
      sessionID,
      ...(raw.created === undefined ? {} : { time: raw.created }),
      part: opencode2ShellPart(sessionID, messageID, row),
    },
  }
}

/** A `shell` message's one part, live or stored. */
export function opencode2ShellPart(sessionID: string, messageID: string, row: Json) {
  const time = record(row.time)
  const start = typeof time?.created === 'number' ? time.created : undefined
  return {
    ...opencode2ShellAsV1(row, start),
    id: opencode2PartId(messageID, 0),
    messageID,
    sessionID,
    type: 'tool',
    ...(start === undefined
      ? { time: undefined }
      : {
          time: { start, ...(typeof time?.completed === 'number' ? { end: time.completed } : {}) },
        }),
  }
}

/** What an assistant message says and does. */
async function* contentEvents(
  ports: Opencode2EventPorts,
  open: Map<string, OpenMessage>,
  id: string,
  raw: NativeEvent,
): AsyncIterable<OpencodeEvent> {
  const data = raw.data ?? {}
  const { sessionID, assistantMessageID: messageID } = data
  if (typeof sessionID !== 'string' || typeof messageID !== 'string') return
  const at = raw.created

  const updated = (message: OpenMessage): OpencodeEvent => ({
    id,
    type: 'message.updated',
    properties: { sessionID, info: opencode2MessageInfo(sessionID, message.info, 'assistant') },
  })
  const partUpdated = (message: OpenMessage, key: string): OpencodeEvent => ({
    id,
    type: 'message.part.updated',
    properties: {
      sessionID,
      ...(at === undefined ? {} : { time: at }),
      part: opencode2Part(
        sessionID,
        messageID,
        message.keys.indexOf(key),
        message.parts.get(key) ?? {},
        record(message.info.model)?.providerID,
      ),
    },
  })

  if (raw.type === 'session.step.started') {
    const created = typeof data.started === 'number' ? data.started : at
    const message: OpenMessage = {
      info: { id: messageID, agent: data.agent, model: data.model, time: { created } },
      keys: [],
      parts: new Map(),
      stepOpened: false,
    }
    open.set(messageID, message)
    yield updated(message)
    return
  }

  const event = /^session\.(step|text|reasoning|tool)\.(.+)$/.exec(raw.type ?? '')
  if (!event) return
  const [, kind, step] = event
  if (kind === 'step' && step !== 'ended' && step !== 'failed') return

  let message = open.get(messageID)
  if (!message) {
    message = openedBefore(
      messageID,
      await ports.message(sessionID, messageID).catch(() => undefined),
    )
    open.set(messageID, message)
    // The runtime places a part by its message, so it has to know this one too.
    yield updated(message)
  }

  if (kind === 'step') {
    open.delete(messageID)
    message.info = {
      ...message.info,
      time: { ...record(message.info.time), completed: at },
      ...(data.finish === undefined ? {} : { finish: data.finish }),
      ...(data.tokens === undefined ? {} : { tokens: data.tokens }),
      ...(data.cost === undefined ? {} : { cost: data.cost }),
      ...(data.error === undefined ? {} : { error: data.error }),
    }
    yield updated(message)
    // How the message ended decides whether its last text is the turn's answer.
    const last = message.keys.at(-1)
    if (step === 'ended' && last?.startsWith('text:')) yield partUpdated(message, last)
    return
  }

  const key = kind === 'tool' ? `tool:${String(data.id)}` : `${kind}:${String(data.ordinal ?? 0)}`
  if (!message.parts.has(key)) {
    message.keys.push(key)
    message.parts.set(key, {
      type: kind,
      ...(kind === 'tool' ? { id: data.id, name: data.name } : { text: '' }),
      time: { created: at },
    })
  }
  const part = message.parts.get(key) ?? {}
  const time = record(part.time)

  if (kind === 'tool') {
    // A call with its arguments still being written has nothing to show yet.
    if (step !== 'called' && step !== 'success' && step !== 'failed') return
    const state = record(part.state)
    message.parts.set(key, {
      ...part,
      state: {
        ...state,
        status: step === 'called' ? 'running' : step === 'success' ? 'completed' : 'error',
        ...(data.input === undefined ? {} : { input: data.input }),
        ...(data.content === undefined ? {} : { content: data.content }),
        ...(data.metadata === undefined ? {} : { metadata: data.metadata }),
        ...(data.error === undefined ? {} : { error: data.error }),
      },
      time: step === 'called' ? { ...time, ran: at } : { ...time, completed: at },
    })
    if (!message.stepOpened) {
      message.stepOpened = true
      yield {
        id,
        type: 'message.part.updated',
        properties: {
          sessionID,
          part: { id: opencode2StepStartId(messageID), messageID, sessionID, type: 'step-start' },
        },
      }
    }
    yield partUpdated(message, key)
    return
  }

  if (step === 'delta') {
    yield {
      id,
      type: 'message.part.delta',
      properties: {
        sessionID,
        messageID,
        partID: opencode2PartId(messageID, message.keys.indexOf(key)),
        field: kind === 'reasoning' ? 'reasoning' : 'text',
        delta: String(data.delta ?? ''),
      },
    }
    return
  }
  if (step === 'ended') {
    message.parts.set(key, {
      ...part,
      text: String(data.text ?? ''),
      time: { ...time, completed: at },
    })
    yield partUpdated(message, key)
    return
  }
  // A thought began (POD-9068): the part exists, with its start and no text
  // yet, so the chat shows "Thinking…" before any words.
  if (step === 'started' && kind === 'reasoning') yield partUpdated(message, key)
}

/** A message this stream joined part-way, from what the server has of it. */
function openedBefore(messageID: string, stored: Json | undefined): OpenMessage {
  const { content, ...info } = stored ?? {}
  const message: OpenMessage = {
    info: { ...info, id: messageID },
    keys: [],
    parts: new Map(),
    stepOpened: false,
  }
  const counts: Record<string, number> = {}
  for (const value of Array.isArray(content) ? content : []) {
    const part = record(value) ?? {}
    const kind = String(part.type)
    const number = counts[kind] ?? 0
    counts[kind] = number + 1
    const key = kind === 'tool' ? `tool:${String(part.id)}` : `${kind}:${number}`
    message.keys.push(key)
    message.parts.set(key, part)
  }
  return message
}

/** A native message's facts under the names the shared runtime reads. */
export function opencode2MessageInfo(
  sessionID: string,
  row: Json,
  role: 'user' | 'assistant' | 'system',
) {
  const model = record(row.model)
  return {
    ...(role === 'assistant' ? opencode2AssistantInfo(row) : row),
    id: String(row.id),
    sessionID,
    role,
    time: row.time as { created?: number; completed?: number } | undefined,
    ...(typeof model?.id === 'string' ? { modelID: model.id } : {}),
    ...(typeof model?.providerID === 'string' ? { providerID: model.providerID } : {}),
  }
}

/** A native part, live or stored, as the shared runtime reads one. */
export function opencode2Part(
  sessionID: string,
  messageID: string,
  place: number,
  native: Json,
  provider: unknown,
) {
  const time = record(native.time)
  const start = time?.ran ?? time?.created
  return {
    ...opencode2PartAsV1(native, provider),
    id: opencode2PartId(messageID, place),
    messageID,
    sessionID,
    type: String(native.type ?? 'text'),
    ...(typeof start === 'number'
      ? {
          time: { start, ...(typeof time?.completed === 'number' ? { end: time.completed } : {}) },
        }
      : { time: undefined }),
  }
}
