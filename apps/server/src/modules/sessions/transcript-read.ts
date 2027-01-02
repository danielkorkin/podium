/**
 * A SESSION'S CONVERSATION, READ FROM PODIUM'S STORE (POD-9056; design POD-9047).
 *
 * One read for the chat views (`sessions.transcriptRead`), the read toolkit (`sessions.read`,
 * `sessions.recap`), the answer delivery and synthesis, and the credential switch's tail. It reads
 * the conversation item store (`chat_items` and its packs, `store/chat-items.ts`), never the
 * transcript lake. So it answers the same with the machine off, revoked or gone. ONE EXCEPTION
 * (POD-9520): while the person keeps transcripts off the server, the messages from before a
 * session's stored ones are on its machine only, and a read that reaches them asks it
 * (`chat-history/older-on-machine.ts`). Text still being written is not stored, so it is not
 * here; the live follow carries it.
 *
 * THE PAGE keeps the shape client apps page with: `items`, `head`, `tail`, `hasMore`, `reset`.
 * Items are in seq order, the order they arrived in. `head` and `tail` are opaque anchors of the
 * first and last item's seq ({@link transcriptAnchor}); an anchor in any other form (a cursor of
 * the machine read this replaced, a saved recap position) answers the newest page with `reset`.
 * `rev` is the session's head rev, read in the same statement as the page. A page holds at most
 * {@link TRANSCRIPT_PAGE_MAX_ITEMS} items and {@link TRANSCRIPT_PAGE_MAX_BYTES} of items.
 *
 * ONE THREAD OVER SEVERAL SESSIONS (POD-127). A session that goes on with another agent's
 * conversation names it (`continuesSessionId`). The chat's read (`thread`) shows that
 * conversation above the session's own, with a divider between: {@link SessionTranscripts.read}.
 *
 * Server code that needs the newest items reads them with {@link readStoredTranscript}, with no
 * reader to check; a person's or an agent's read goes through {@link SessionTranscripts.read}.
 */
import { AgentKind, type ResumeRef, type SessionId, type TranscriptItem } from '@podium/model'
import { MACHINE_QUERY_KINDS as K, type QueryParsedRequest } from '@podium/protocol'
import { harnessDisplayName } from '../../harness-manifest'
import type { SessionStore } from '../../store'
import {
  type ChatItemsPage,
  type ChatItemsRepository,
  type StoredChatItem,
  UnreadableChatPack,
} from '../../store/chat-items'
import type { SessionRow } from '../../store/types'
import type { OlderOnMachine, OlderOnMachineReads } from '../chat-history/older-on-machine'
import { MachineQueryRefused } from '../machine-queries'
import { defineQueryKind, type ForMachineContext } from '../machine-queries/kinds'
import type { LakeReadSession, MemoryReader } from '../memory/service'
import { DEPLOYMENT, perf } from '../perf/registry'
import type { SessionHistoryState } from './session'

/** The most items one page holds. */
export const TRANSCRIPT_PAGE_MAX_ITEMS = 2_000
/** The most bytes of items (their JSON) one page holds; a single larger item is a page alone. */
export const TRANSCRIPT_PAGE_MAX_BYTES = 4 * 1024 * 1024
/**
 * The most store reads one page takes. A packed session's store read reads at most one pack
 * file, so a page that crosses packs takes one read each; past this the page ends short, with
 * `hasMore`, and the next page goes on from its end.
 */
const PAGE_READS_MAX = 8

/** A page of a session's conversation as the server answers it. */
export interface TranscriptSlice {
  /** The client's buffer is replaced: the anchor was not one of this read's, so this is the
   *  newest page. */
  reset?: boolean
  items: TranscriptItem[]
  /** The anchor of the page's first item: `before` it pages older. */
  head?: string
  /** The anchor of the page's last item: `after` it pages newer. */
  tail?: string
  /** Items remain in the direction read. */
  hasMore: boolean
  /** The session's head rev when the page was read: every item new or changed up to it is in
   *  the store. */
  rev: number
  /**
   * What became of the session's history from before the store (POD-9060): null while its
   * machine has not copied it up, then `done`, `none` or `cannot-join`. Set by
   * {@link SessionTranscripts.read}, from the session's row.
   */
  historyState?: SessionHistoryState | null
  /**
   * Transcripts are kept off the server and this session's older messages are on its machine
   * (POD-9520): how reading them there went. Absent everywhere else.
   */
  onMachine?: OlderOnMachine
}

const ANCHOR = /^s:(-?\d{1,16})$/

/** The opaque anchor of an item's place, its seq. */
export function transcriptAnchor(seq: number): string {
  return `s:${seq}`
}

/** The seq an anchor names; undefined for an anchor in any other form. */
export function anchorSeq(anchor: string): number | undefined {
  const match = ANCHOR.exec(anchor)
  if (!match) return undefined
  const seq = Number(match[1])
  return Number.isSafeInteger(seq) ? seq : undefined
}

/** What a transcript read asks for. */
export interface TranscriptReadInput {
  sessionId: SessionId
  anchor?: string
  direction: 'before' | 'after'
  limit: number
}

type AddressedRequest = QueryParsedRequest<typeof K.transcriptContext>

/**
 * Fill where the transcript is from the session's row, for the `transcript.context` query: its
 * harness, folder, resume reference and the path discovery recorded. The machine asked must be
 * the session's own.
 */
async function transcriptAddress<R extends Pick<AddressedRequest, 'sessionId'>>(
  request: R,
  { store, machineId }: ForMachineContext,
): Promise<R & Omit<AddressedRequest, 'sessionId'>> {
  const session = transcriptSessionOf(await store.sessions.getSession(request.sessionId))
  if (!session || session.machineId !== machineId)
    throw new MachineQueryRefused('forbidden', 'That session is not on this machine.')
  const nativeId = session.resume?.value
  const pathHint = nativeId
    ? await store.conversations.registry.segmentPath(machineId, nativeId)
    : undefined
  return {
    ...request,
    agentKind: session.agentKind,
    cwd: session.cwd,
    ...(session.resume ? { resume: session.resume } : {}),
    ...(pathHint ? { pathHint } : {}),
  }
}

/** Where a session's transcript is, from its row; undefined for no row or a deleted one. */
export function transcriptSessionOf(
  row: SessionRow | undefined,
): (LakeReadSession & { cwd: string }) | undefined {
  if (!row || row.deletedAt) return undefined
  const agentKind = AgentKind.safeParse(row.agentKind)
  if (!agentKind.success) return undefined
  return {
    machineId: row.machineId,
    agentKind: agentKind.data,
    cwd: row.cwd,
    ...(row.resumeKind && row.resumeValue
      ? { resume: { kind: row.resumeKind, value: row.resumeValue } as ResumeRef }
      : {}),
  }
}

// Asked by server code only: the caller has checked the reader before it asks.
defineQueryKind({
  kind: K.transcriptOlder,
  serverFields: ['agentKind', 'cwd', 'resume', 'pathHint'],
  forMachine: transcriptAddress,
})
defineQueryKind({
  kind: K.transcriptContext,
  serverFields: ['agentKind', 'cwd', 'resume', 'pathHint'],
  forMachine: transcriptAddress,
})

/** The JSON bytes of an item, as a page carries it. */
function itemBytes(item: TranscriptItem): number {
  return Buffer.byteLength(JSON.stringify(item), 'utf8')
}

/**
 * ONE PAGE OF A SESSION'S CONVERSATION FROM THE STORE, for server code that has no reader to
 * check (the credential switch's tail, the answer delivery, the question synthesis) and for
 * {@link SessionTranscripts.read} once it has checked one.
 *
 * The page reads `limit + 1` items, so the one more says whether there are more. An unpacked
 * session's page is one statement whatever its size: the store read is a seek on the session's
 * seqs, with its head rev from the same statement. A packed session's store read reads at most
 * one pack file and may answer fewer items though older ones exist; the page then reads on from
 * where that read ended, at most {@link PAGE_READS_MAX} reads in all.
 */
export async function readStoredTranscript(
  chatItems: Pick<ChatItemsRepository, 'newest' | 'before' | 'after'>,
  input: TranscriptReadInput,
  options: TranscriptPageOptions = {},
): Promise<TranscriptSlice> {
  const limit = Math.max(0, Math.min(TRANSCRIPT_PAGE_MAX_ITEMS, Math.floor(input.limit)))
  const at = input.anchor === undefined ? undefined : anchorSeq(input.anchor)
  // An anchor this read did not give: the newest page, and the client replaces what it holds.
  const reset = input.anchor !== undefined && at === undefined
  const after = !reset && input.direction === 'after'
  const want = limit + 1
  let stored: StoredChatItem[] = []
  let rev: number | undefined
  // The store has no item past the last one read in the page's direction.
  let exhausted = false
  for (let reads = 0; reads < PAGE_READS_MAX; reads++) {
    const need = want - stored.length
    let page: ChatItemsPage
    try {
      page = after
        ? await chatItems.after(input.sessionId, stored.at(-1)?.seq ?? (at as number), need)
        : stored.length === 0 && at === undefined
          ? await chatItems.newest(input.sessionId, need)
          : await chatItems.before(input.sessionId, stored[0]?.seq ?? (at as number), need)
    } catch (err) {
      // The storage did not answer for a pack further on: the page ends short of it (POD-9535).
      if (stored.length > 0 && err instanceof UnreadableChatPack) break
      throw err
    }
    rev ??= page.head
    stored = after ? [...stored, ...page.items] : [...page.items, ...stored]
    if (page.items.length === 0 || (page.packed !== true && page.items.length < need)) {
      exhausted = true
      break
    }
    if (page.packed !== true || stored.length >= want) break
  }
  let hasMore = stored.length > limit || !exhausted
  // `limit` items, the nearest to the anchor: the oldest of a `before` page are left out.
  stored = after ? stored.slice(0, limit) : stored.slice(Math.max(0, stored.length - limit))
  // The byte bound, from the anchor's side: a page keeps at least one item, so paging goes on.
  const maxBytes = options.maxBytes ?? TRANSCRIPT_PAGE_MAX_BYTES
  let bytes = 0
  let kept = 0
  const order = after ? stored : [...stored].reverse()
  for (const entry of order) {
    bytes += itemBytes(entry.item)
    if (kept > 0 && bytes > maxBytes) break
    kept++
  }
  if (kept < stored.length) {
    hasMore = true
    stored = after ? stored.slice(0, kept) : stored.slice(stored.length - kept)
  }
  const first = stored[0]
  const last = stored.at(-1)
  return {
    ...(reset ? { reset: true } : {}),
    items: options.positions
      ? stored.map((entry) => ({ ...entry.item, seq: entry.seq, rev: entry.rev }))
      : stored.map((entry) => entry.item),
    ...(first ? { head: transcriptAnchor(first.seq) } : {}),
    ...(last ? { tail: transcriptAnchor(last.seq) } : {}),
    hasMore,
    rev: rev ?? 0,
  }
}

/** How a page is answered. */
export interface TranscriptPageOptions {
  /** Each item carries its place (`seq`) and version (`rev`) in the store: the chat's pages,
   *  which a client app places and follows by (POD-9057). Server readers leave it out. */
  positions?: boolean
  /** The most bytes of items this page holds; {@link TRANSCRIPT_PAGE_MAX_BYTES} when absent. */
  maxBytes?: number
}

/** How a reader's page is answered. */
export interface SessionReadOptions extends Pick<TranscriptPageOptions, 'positions'> {
  /** Read on into the sessions this one continues (POD-127): the chat's pages. */
  thread?: boolean
}

/**
 * THE PLACE OF AN EARLIER SESSION'S ITEM IN THE THREAD (POD-127). The session a chat opens keeps
 * its own seqs; the session it continues is one span lower, the one before that two. An item's
 * thread seq so orders the whole thread, and names the session it is in. A span's lowest place
 * is the divider that opens it. Seqs count a session's items from 0 both ways, far inside half
 * a span.
 */
const THREAD_SPAN = 1e12
/** The most sessions back a chat reads. */
export const THREAD_DEPTH_MAX = 20

const threadSeq = (depth: number, seq: number): number => seq - depth * THREAD_SPAN
const threadDepthOf = (seq: number): number =>
  Math.max(0, -Math.floor((seq + THREAD_SPAN / 2) / THREAD_SPAN))
/** The divider's place in its own session's span. */
const DIVIDER_SEQ = -THREAD_SPAN / 2

/** The divider between a session's messages and those of the session it continues. */
function continuedItem(row: SessionRow): TranscriptItem {
  return {
    id: `continued:${row.id}`,
    role: 'system',
    systemKind: 'continued',
    ts: row.createdAt,
    text: `Continued with ${harnessDisplayName(row.agentKind)}`,
  }
}

/** {@link readStoredTranscript} over a store's items: the read server code is handed. */
export function storedTranscriptReader(
  chatItems: Pick<ChatItemsRepository, 'newest' | 'before' | 'after'>,
): (input: TranscriptReadInput) => Promise<TranscriptSlice> {
  return async (input) => await readStoredTranscript(chatItems, input)
}

export interface SessionTranscriptsDeps {
  readonly store: Pick<SessionStore, 'sessions' | 'chatItems'>
  /** Whether the reader may read the session's transcript. */
  readonly canReadSession: (reader: MemoryReader, sessionId: SessionId) => Promise<boolean>
  /** The messages kept on the session's machine (POD-9520); absent: only the store is read. */
  readonly older?: Pick<OlderOnMachineReads, 'staysThere' | 'page'>
}

export class SessionTranscripts {
  constructor(private readonly deps: SessionTranscriptsDeps) {}

  /** One page of the session's conversation, for a reader who may read it; else an empty page. */
  async read(
    input: TranscriptReadInput,
    reader: MemoryReader,
    options: SessionReadOptions = {},
  ): Promise<TranscriptSlice> {
    const startedAt = performance.now()
    try {
      const row = await this.readable(reader, input.sessionId)
      if (!row) return { items: [], hasMore: false, rev: 0, historyState: null }
      const page =
        options.thread && row.continuesSessionId
          ? await this.readThread(row, input, reader, options)
          : {
              ...(await readStoredTranscript(this.deps.store.chatItems, input, options)),
              historyState: row.historyState ?? null,
            }
      perf.record('phase', 'transcriptRead.items', page.items.length, DEPLOYMENT)
      if (input.direction !== 'before' || (options.thread && row.continuesSessionId)) return page
      const before = input.anchor === undefined ? undefined : anchorSeq(input.anchor)
      const older = await this.older(row, page, { before, limit: input.limit, depth: 0 }, options)
      return { ...page, ...older }
    } finally {
      perf.record('phase', 'transcriptRead.total', performance.now() - startedAt, DEPLOYMENT)
    }
  }

  /** The session's row, when it exists and the reader may read its transcript. */
  private async readable(
    reader: MemoryReader,
    sessionId: SessionId,
  ): Promise<SessionRow | undefined> {
    if (!(await this.deps.canReadSession(reader, sessionId))) return undefined
    const row = await this.deps.store.sessions.getSession(sessionId)
    return row && !row.deletedAt ? row : undefined
  }

  /**
   * A PAGE OF THE THREAD (POD-127): the session's own items and, past their end, those of the
   * session it continues, and so on back. Each earlier session is checked for the reader like the
   * first; one that is gone or not theirs ends the thread there. `rev` is always the opened
   * session's, whose items alone are followed: an earlier session's items carry rev 0.
   */
  private async readThread(
    opened: SessionRow,
    input: TranscriptReadInput,
    reader: MemoryReader,
    options: SessionReadOptions,
  ): Promise<TranscriptSlice> {
    const { chatItems } = this.deps.store
    const limit = Math.max(1, Math.min(TRANSCRIPT_PAGE_MAX_ITEMS, Math.floor(input.limit)))
    const at = input.anchor === undefined ? undefined : anchorSeq(input.anchor)
    const reset = input.anchor !== undefined && at === undefined
    const after = !reset && input.direction === 'after'
    const chain: SessionRow[] = [opened]
    const rowAt = async (depth: number): Promise<SessionRow | undefined> => {
      while (chain.length <= depth) {
        const next = chain.at(-1)?.continuesSessionId
        if (!next || chain.length > THREAD_DEPTH_MAX || chain.some((row) => row.id === next))
          return undefined
        const row = await this.readable(reader, next)
        if (!row) return undefined
        chain.push(row)
      }
      return chain[depth]
    }

    let depth = at === undefined ? 0 : threadDepthOf(at)
    // Read before any item, so every item up to it is in the store by the time items are read.
    let pageRev = depth === 0 ? undefined : (await chatItems.newest(opened.id, 1)).head
    let anchor = at === undefined ? undefined : at + depth * THREAD_SPAN
    let entries: { seq: number; item: TranscriptItem }[] = []
    let bytes = 0
    let hasMore = false
    let last = opened
    /** The page reached the start of everything the store holds of the thread. */
    let atStart = false
    const add = (found: typeof entries) => {
      entries = after ? [...entries, ...found] : [...found, ...entries]
    }
    for (;;) {
      const row = await rowAt(depth)
      // An anchor in a session the reader has lost since: nothing more that way.
      if (!row) break
      last = row
      if (entries.length >= limit || bytes >= TRANSCRIPT_PAGE_MAX_BYTES) {
        hasMore = true
        break
      }
      const page = await readStoredTranscript(
        chatItems,
        {
          sessionId: row.id,
          direction: after ? 'after' : 'before',
          limit: limit - entries.length,
          ...(anchor === undefined ? {} : { anchor: transcriptAnchor(anchor) }),
        },
        { positions: true, maxBytes: TRANSCRIPT_PAGE_MAX_BYTES - bytes },
      )
      if (depth === 0) pageRev ??= page.rev
      for (const item of page.items) bytes += itemBytes(item)
      const here = depth
      add(
        page.items.map((item) => {
          const seq = threadSeq(here, item.seq ?? 0)
          return { seq, item: options.positions ? threadItem(item, seq, here) : bare(item) }
        }),
      )
      if (page.hasMore) {
        hasMore = true
        break
      }
      if (after) {
        if (depth === 0) break
        depth--
        const newer = chain[depth] as SessionRow
        const seq = threadSeq(depth, DIVIDER_SEQ)
        const divider = continuedItem(newer)
        add([{ seq, item: options.positions ? threadItem(divider, seq, 1) : divider }])
        anchor = DIVIDER_SEQ
        continue
      }
      if (!(await rowAt(depth + 1))) {
        atStart = true
        break
      }
      if (anchor === undefined || anchor > DIVIDER_SEQ) {
        const seq = threadSeq(depth, DIVIDER_SEQ)
        const divider = continuedItem(row)
        add([{ seq, item: options.positions ? threadItem(divider, seq, 1) : divider }])
      }
      depth++
      anchor = undefined
    }
    // The divider is one item more than a full page may hold; the far end gives way.
    if (entries.length > limit) {
      entries = after ? entries.slice(0, limit) : entries.slice(entries.length - limit)
      hasMore = true
    }
    const head = entries[0]
    const tail = entries.at(-1)
    const slice: TranscriptSlice = {
      ...(reset ? { reset: true } : {}),
      items: entries.map((entry) => entry.item),
      ...(head ? { head: transcriptAnchor(head.seq) } : {}),
      ...(tail ? { tail: transcriptAnchor(tail.seq) } : {}),
      hasMore,
      rev: pageRev ?? 0,
      historyState: last.historyState ?? null,
    }
    if (!atStart) return slice
    const before = { before: anchor, limit: input.limit, depth }
    return { ...slice, ...(await this.older(last, slice, before, options)) }
  }

  /**
   * What the machine adds to a page that reached the start of what the store holds of `row`, the
   * session read or, in a thread, the earliest one in it. A page with stored items only says there
   * may be more, so opening a chat never waits for the machine; the next page, below them, is the
   * machine's. `depth` places that session's items in the thread.
   */
  private async older(
    row: SessionRow,
    page: Pick<TranscriptSlice, 'items' | 'hasMore'>,
    at: { readonly before: number | undefined; readonly limit: number; readonly depth: number },
    options: SessionReadOptions,
  ): Promise<Partial<TranscriptSlice> | undefined> {
    const reads = this.deps.older
    if (!reads || row.historyState || page.hasMore || row.agentKind === 'shell') return
    if (!(await reads.staysThere())) return
    if (page.items.length > 0) return { hasMore: true, onMachine: 'more' }
    const limit = Math.max(1, Math.min(TRANSCRIPT_PAGE_MAX_ITEMS, Math.floor(at.limit)))
    const found = await reads.page(row.id, { before: at.before, limit })
    if (!found) return
    const first = found.items[0]
    const last = found.items.at(-1)
    return {
      items: found.items.map(({ seq, item }) =>
        // Rev 0, as a copied message has: it was never changed since the store exists.
        options.positions ? { ...item, seq: threadSeq(at.depth, seq), rev: 0 } : item,
      ),
      ...(first ? { head: transcriptAnchor(threadSeq(at.depth, first.seq)) } : {}),
      ...(last ? { tail: transcriptAnchor(threadSeq(at.depth, last.seq)) } : {}),
      hasMore: found.onMachine === 'more',
      onMachine: found.onMachine,
    }
  }
}

/** An item at its place in the thread. Only the opened session's items have a rev to follow. */
const threadItem = (item: TranscriptItem, seq: number, depth: number): TranscriptItem =>
  depth === 0 ? item : { ...item, seq, rev: 0 }

/** An item without the place and version the page read gave it. */
function bare({ seq: _seq, rev: _rev, ...item }: TranscriptItem): TranscriptItem {
  return item
}
