/**
 * ONE OPENCODE 2 PART, in the shape and under the id 1.x's readers know
 * (measured, 2.6.7).
 *
 * The store reader (`db-v2.ts`) and the server driver's client
 * (`driver/families/opencode2/client.ts`) see the same part: one as a
 * `session_part` row, the other live. A chat joins the two by id, so both take
 * the id and the shape from here.
 */

type Json = Record<string, unknown>

/** A part is named by its message and its place in the message's content, which
 *  is the `ordinal` of its `session_part` row. */
export function opencode2PartId(messageId: string, place: number): string {
  return `${messageId}:${String(place).padStart(4, '0')}`
}

/** The part 1.x opens a step with, which groups the tools of one message. */
export function opencode2StepStartId(messageId: string): string {
  return `${messageId}:step`
}

/** An assistant message's own facts, with an interrupt named as 1.x names it. */
export function opencode2AssistantInfo(info: Json): Json {
  return {
    ...info,
    role: 'assistant',
    ...(record(info.error)?.type === 'aborted' ? { error: { name: 'MessageAborted' } } : {}),
  }
}

/** A part in 1.x's shape. A thought's `native` provider data is left out. */
export function opencode2PartAsV1(part: Json, provider: unknown): Json {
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

/** A command the person ran themselves (`shell` message), as 1.x's tool part. */
export function opencode2ShellAsV1(shell: Json, start: unknown): Json {
  const output = record(shell.output)
  return {
    type: 'tool',
    tool: 'bash',
    callID: shell.shellID,
    state: {
      status: shell.status === 'running' ? 'running' : shell.exit === 0 ? 'completed' : 'error',
      input: { command: shell.command },
      ...(typeof output?.output === 'string' ? { output: output.output } : {}),
      metadata: { truncated: output?.truncated === true },
      time: { start, end: record(shell.time)?.completed },
    },
  }
}

export function record(value: unknown): Json | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Json)
    : undefined
}
