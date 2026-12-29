import { opencode2PartId } from '../../../opencode/parts-v2.js'
import {
  type OpencodeClient,
  type OpencodeClientConfig,
  OpencodeHttpError,
  SHELL_REQUEST_TIMEOUT_MS,
} from '../opencode/client.js'
import type {
  OpencodeMessageWithParts,
  OpencodePermissionReply,
  OpencodePromptAdmission,
  OpencodePromptBody,
  OpencodeQuestionAnswers,
  OpencodeSession,
} from '../opencode/protocol.js'
import {
  opencode2Events,
  opencode2MessageInfo,
  opencode2Part,
  opencode2ShellPart,
} from './events.js'
import { answerForField, formToQuestion, type Opencode2Form } from './forms.js'
import { pendingPromptIds } from './pending.js'

/** Adapter from OpenCode 2's `/api` surface to the OpenCode 1 runtime port, so
 * both protocol generations share the RuntimeDriver implementation and
 * conformance. Session routes are scoped by path and `/api/event` covers every
 * location of the server; there is no directory query parameter.
 *
 * Measured on 2.6.7, whose schema is served at `/openapi.json`. 1.18.x also
 * serves an `/api`, with a nested `prompt` and another event schema: it stays on
 * the v1 client (POD-4864). */
export function createOpencode2Client(config: OpencodeClientConfig): OpencodeClient {
  const fetcher = config.fetch ?? globalThis.fetch
  const auth = `Basic ${base64(`${config.username}:${config.password}`)}`
  const timeoutMs = config.timeoutMs ?? 30_000
  let session: string | undefined
  const forms = new Map<string, Opencode2Form>()
  const pending = new Map<string, Set<string>>()
  const remember = (sessionID: string, messageID: string, admitted: boolean) => {
    if (!admitted) {
      pending.get(sessionID)?.delete(messageID)
      return
    }
    let ids = pending.get(sessionID)
    if (!ids) {
      ids = new Set()
      pending.set(sessionID, ids)
    }
    ids.add(messageID)
  }
  const request = async (
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
    signal?: AbortSignal,
    streaming = false,
    limitMs = timeoutMs,
  ) => {
    const timer = new AbortController()
    const onAbort = (): void => timer.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    const timeout = setTimeout(() => timer.abort(), limitMs)
    if (typeof timeout === 'object' && 'unref' in timeout) timeout.unref()
    let response: Response
    try {
      response = await fetcher(`${config.baseUrl}${path}`, {
        method,
        headers: {
          authorization: auth,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: timer.signal,
        // Bun ends a request after five minutes on its own.
        ...(limitMs > timeoutMs ? { timeout: false } : {}),
      } as RequestInit)
    } finally {
      clearTimeout(timeout)
      if (!streaming) signal?.removeEventListener('abort', onAbort)
    }
    // The status travels as data: the driver refuses a send only on the 400 or
    // 404 measured to record nothing, never on a 409, which means the id IS
    // recorded (POD-4834, POD-4839).
    if (!response.ok)
      throw new OpencodeHttpError(response.status, `${method} ${path}`, await response.text())
    return response
  }
  const sid = () => {
    if (!session) throw new Error('opencode2 session is not bound')
    return session
  }

  return {
    baseUrl: config.baseUrl,
    async readJson(path, options) {
      if (!path.startsWith('/') || path.startsWith('//'))
        throw new Error('Expected relative GET path')
      const signal = options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs)])
        : AbortSignal.timeout(options.timeoutMs)
      signal.throwIfAborted()
      const response = await request('GET', path, undefined, signal, true)
      return response.json()
    },
    async health() {
      try {
        await request('GET', '/api/info')
        return true
      } catch {
        return false
      }
    },
    async createSession(input) {
      const model = input?.model
      const response = await request('POST', '/api/session', {
        title: input?.title,
        agent: input?.agent,
        location: { directory: config.directory },
        ...(model
          ? {
              model: {
                providerID: model.providerID,
                id: model.id,
                variant: model.variant,
              },
            }
          : {}),
      })
      const row = ((await response.json()) as { data: OpencodeSession }).data
      session = row.id
      return row
    },
    async defaultModel() {
      const query = new URLSearchParams({ 'location[directory]': config.directory })
      const response = await request('GET', `/api/model/default?${query}`)
      const { data } = (await response.json()) as {
        data: { providerID: string; id: string } | null
      }
      return data ? { providerID: data.providerID, modelID: data.id } : undefined
    },
    async getSession(sessionId) {
      session = sessionId
      const response = await request('GET', `/api/session/${encodeURIComponent(sessionId)}`)
      return ((await response.json()) as { data: OpencodeSession }).data
    },
    async prompt(sessionId, body: OpencodePromptBody): Promise<OpencodePromptAdmission> {
      session = sessionId
      const current =
        !body.model && body.variant !== undefined ? await this.getSession(sessionId) : undefined
      const model =
        body.model ??
        (current?.model
          ? { providerID: current.model.providerID, modelID: current.model.id }
          : body.variant
            ? await this.defaultModel?.()
            : undefined)
      if (body.variant && !model)
        throw new Error('OpenCode has not reported a model to configure effort on')
      if (model) {
        await request('POST', `/api/session/${encodeURIComponent(sessionId)}/model`, {
          model: {
            providerID: model.providerID,
            id: model.modelID,
            ...(body.variant ? { variant: body.variant } : {}),
          },
        })
      }
      if (body.agent) {
        await request('POST', `/api/session/${encodeURIComponent(sessionId)}/agent`, {
          agent: body.agent,
        })
      }
      if (body.system !== undefined) {
        await request(
          'PUT',
          `/api/experimental/session/${encodeURIComponent(sessionId)}/instructions/entries/podium-system`,
          {
            value: body.system,
          },
        )
      }
      const text = body.parts
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n')
      const files = body.parts
        .filter((part) => part.type === 'file')
        .map((part) => ({ uri: part.url, ...(part.filename ? { name: part.filename } : {}) }))
      /**
       * DURABLE ADMISSION OF ONE INPUT PER ID (POD-4813; measured on
       * beta-18866). The 200 answers with the admitted input, and a repeat of
       * an id answers with the ORIGINAL admission — its first text, no second
       * record, no second turn. This is a durable hold outside the conversation;
       * only promotion and its user row can confirm delivery (POD-4819 §4).
       *
       * `queue` UNLESS THE RUNTIME ASKS TO STEER. A plain send posts only once
       * opencode reports the session idle, and `queue` keeps it waiting if a
       * turn opened in between (a human at an attached terminal). A `steer`
       * (POD-7707) posts into the running turn on purpose: measured on
       * beta-18866, a `steer` prompt posted during a tool call is recorded
       * right after that call and the turn's next step answers it, while a
       * `queue` prompt waits for the whole turn and gets a reply of its own.
       */
      let response: Response
      try {
        response = await request('POST', `/api/session/${encodeURIComponent(sessionId)}/prompt`, {
          id: body.messageID,
          text,
          ...(files.length > 0 ? { files } : {}),
          delivery: body.delivery ?? 'queue',
        })
      } catch (error) {
        if (!(error instanceof OpencodeHttpError) || error.status !== 409) throw error
        // Ids are unique per database. Both measured builds answer 409 for
        // another session's id; stable also does so for different text under
        // our id. This means already recorded, never a refusal. Credit only
        // the user text record found under our id in THIS session's history.
        // An absent (possibly pending) record or a failed lookup leaves the
        // original 409 unproven, including when the lookup answers 400/404.
        const recorded = await this.messages(sessionId).catch(() => [])
        if (
          recorded.some(
            (message) =>
              message.info.id === body.messageID &&
              message.info.role === 'user' &&
              message.parts.some((part) => part.type === 'text'),
          )
        ) {
          return { textPartId: opencode2PartId(body.messageID, 0) }
        }
        const pendingIds: readonly string[] =
          (await this.pendingPrompts?.(sessionId).catch(() => [])) ?? []
        if (pendingIds.includes(body.messageID)) {
          return { held: 'durable' }
        }
        throw error
      }
      const admitted = ((await response.json()) as { data?: { id?: unknown; sessionID?: unknown } })
        .data
      // A successful admission must echo both our session and our message id.
      // Cross-session collisions answer 409, handled by the lookup above.
      if (admitted?.sessionID !== sessionId || admitted.id !== body.messageID) {
        throw new Error(
          `opencode2 did not admit ${body.messageID} to ${sessionId}: ${JSON.stringify(admitted)}`,
        )
      }
      remember(sessionId, body.messageID, true)
      return { held: 'durable' }
    },
    async shell(sessionId, { messageID, command }) {
      const path = `/api/session/${encodeURIComponent(sessionId)}/shell`
      const body = { id: messageID, command }
      await request('POST', path, body, undefined, false, SHELL_REQUEST_TIMEOUT_MS)
    },
    async abort(sessionId) {
      await request('POST', `/api/session/${encodeURIComponent(sessionId)}/interrupt`)
    },
    async pendingPrompts(sessionId) {
      const stored = config.databasePath
        ? pendingPromptIds(config.databasePath, sessionId)
        : undefined
      return stored ?? [...(pending.get(sessionId) ?? [])]
    },
    async messages(sessionId) {
      session = sessionId
      const rows: Array<Record<string, unknown>> = []
      let path = `/api/session/${encodeURIComponent(sessionId)}/message?order=asc&limit=200`
      for (;;) {
        const response = await request('GET', path)
        const page = (await response.json()) as {
          data?: Array<Record<string, unknown>>
          cursor?: { next?: string | null }
        }
        rows.push(...(page.data ?? []))
        if (!page.cursor?.next) break
        path = `/api/session/${encodeURIComponent(
          sessionId,
        )}/message?limit=200&cursor=${encodeURIComponent(page.cursor.next)}`
      }
      return rows.map((row): OpencodeMessageWithParts => {
        const id = String(row.id)
        if (row.type === 'shell') {
          return {
            info: opencode2MessageInfo(sessionId, { id, time: row.time }, 'user'),
            parts: [opencode2ShellPart(sessionId, id, row)],
          }
        }
        const role =
          row.type === 'user' ? 'user' : row.type === 'assistant' ? 'assistant' : 'system'
        const { content, ...info } = row
        // A user row is its one text part; only a reply has content.
        const parts =
          role === 'user'
            ? typeof row.text === 'string'
              ? [{ type: 'text', text: row.text }]
              : []
            : Array.isArray(content)
              ? (content as Array<Record<string, unknown>>)
              : []
        if (role === 'user' && parts.length) remember(sessionId, id, false)
        const provider = (row.model as { providerID?: string } | undefined)?.providerID
        return {
          info: opencode2MessageInfo(sessionId, info, role),
          parts: parts.map((part, place) => opencode2Part(sessionId, id, place, part, provider)),
        }
      })
    },
    async permissions() {
      const response = await request('GET', `/api/session/${encodeURIComponent(sid())}/permission`)
      const rows = ((await response.json()) as { data?: Array<Record<string, unknown>> }).data ?? []
      return rows.map((row) => ({
        id: String(row.id),
        sessionID: String(row.sessionID),
        permission: String(row.action),
        patterns: Array.isArray(row.resources) ? row.resources.map(String) : [],
        metadata: (row.metadata ?? {}) as Record<string, unknown>,
        always: Array.isArray(row.save) ? row.save.map(String) : [],
      }))
    },
    async questions() {
      const response = await request('GET', `/api/session/${encodeURIComponent(sid())}/form`)
      const rows = ((await response.json()) as { data?: Opencode2Form[] }).data ?? []
      forms.clear()
      for (const row of rows) forms.set(row.id, row)
      return rows.map(formToQuestion)
    },
    async replyPermission(requestId, reply: OpencodePermissionReply, message) {
      await request(
        'POST',
        `/api/session/${encodeURIComponent(
          sid(),
        )}/permission/${encodeURIComponent(requestId)}/reply`,
        { decision: reply, message },
      )
    },
    async replyQuestion(requestId: string, answers: OpencodeQuestionAnswers) {
      let form = forms.get(requestId)
      if (!form) {
        const response = await request('GET', `/api/session/${encodeURIComponent(sid())}/form`)
        const rows = ((await response.json()) as { data?: Opencode2Form[] }).data ?? []
        for (const row of rows) forms.set(row.id, row)
        form = forms.get(requestId)
      }
      if (!form) throw new Error(`opencode2 form ${requestId} is no longer pending`)
      const answer = Object.fromEntries(
        form.fields.map((field, index) => [field.key, answerForField(field, answers[index] ?? [])]),
      )
      await request(
        'POST',
        `/api/session/${encodeURIComponent(sid())}/form/${encodeURIComponent(requestId)}/reply`,
        { answer },
      )
      forms.delete(requestId)
    },
    async rejectQuestion(requestId) {
      await request(
        'DELETE',
        `/api/session/${encodeURIComponent(sid())}/form/${encodeURIComponent(requestId)}`,
      )
    },
    events(signal, onContextPayload) {
      return opencode2Events(
        {
          open: (streamSignal) => request('GET', '/api/event', undefined, streamSignal, true),
          message: async (sessionId, messageId) => {
            const path = `/api/session/${encodeURIComponent(sessionId)}/message/${encodeURIComponent(messageId)}`
            const response = await request('GET', path, undefined, signal)
            return ((await response.json()) as { data?: Record<string, unknown> }).data
          },
          remember,
          ...(onContextPayload ? { onContextPayload } : {}),
        },
        signal,
      )
    },
  }
}

function base64(value: string): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(value).toString('base64')
  return btoa(value)
}
