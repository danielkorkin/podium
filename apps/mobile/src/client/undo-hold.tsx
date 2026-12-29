/**
 * THE UNDO HOLD, CONNECTED: storage, connection, app state, and how each kind is sent.
 * The rule itself is in `lib/undo-hold.ts`.
 *
 * A screen calls `useHeld()` and one of `answer`, `reply`, `offer` or `merge`. The bar with Undo
 * is drawn by the shell; the screen shows the choice as made while `isDeciding(subject)` is true.
 */

import { randomUUID } from '@podium/client-core/id'
import { useCommands } from '@podium/client-core/react'
import { issueMergeEffect } from '@podium/client-core/spawn-agent'
import { createEffectOnce } from '@podium/client-core/submit-once'
import { UNDO_HOLD_KEY } from '@podium/client-core/ui-state'
import { here } from '@podium/client-graph/lookup'
import type { MobxPool } from '@podium/client-graph/pool'
import { awaitAnswer } from '@podium/client-graph/write/await-effect'
import type { IssueId, SessionId } from '@podium/model'
import { submitNow } from '@podium/protocol'
import { reaction } from 'mobx'
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { AccessibilityInfo, Alert, AppState } from 'react-native'
import { withBackgroundTime } from '../lib/background-time'
import { answerTo, type HeldAnswer } from '../lib/held-answer'
import { followApp } from '../lib/hold-lifecycle'
import {
  type HeldSend,
  type HoldKind,
  HoldRefused,
  holdHandover,
  UNDO_HOLD_MS,
  UNDO_HOLD_SCREEN_READER_MS,
  UndoHold,
} from '../lib/undo-hold'
import { haptic } from '../theme/haptics'
import { poolBooting, useConnected, useTrpc, useUiState } from './hooks'
import { useMobilePool, useMobilePoolNow } from './mobile-pool'
import { useMobileShell } from './shell'
import type { MobileTrpc } from './trpc'

/** The agent's question an answer belongs to, as it was on screen. */
export interface QuestionRef {
  readonly interactionId: string
  /** The question record's `fingerprint`: it changes with the words or the options. */
  readonly fingerprint: string
}

interface AnswerPayload extends QuestionRef {
  readonly sessionId: SessionId
  readonly answer: HeldAnswer
}
interface MessagePayload {
  readonly sessionId: SessionId
  readonly text: string
  /** The session is parked: wake it first. */
  readonly wake: boolean
  readonly question?: QuestionRef
  readonly offerCreatedAt?: string
}
interface MergePayload {
  readonly issueId: IssueId
}

/** Connecting to a slow server replaces the provider below; the holds in it go on. */
const handover = holdHandover()
const HoldContext = createContext<UndoHold | null>(null)
const NOTHING: readonly HeldSend[] = []

export function UndoHoldProvider({ owner, children }: { owner: string; children: ReactNode }) {
  const ui = useUiState()
  const api = useTrpc()
  const { answer } = useCommands<MobileTrpc>().sessions
  const connected = useConnected()
  const pool = useMobilePool()
  const poolNow = useMobilePoolNow()
  const { flushLocalData } = useMobileShell()
  const screenReader = useScreenReader()
  // Read when used, so that none of them makes a new hold.
  const live = useRef({ flushLocalData, screenReader, connected })
  live.current = { flushLocalData, screenReader, connected }

  const [hold, setHold] = useState<UndoHold | null>(null)
  useEffect(() => {
    const next = new UndoHold({
      owner,
      read: () => ui.get(UNDO_HOLD_KEY),
      write: (value) => ui.set(UNDO_HOLD_KEY, value),
      flush: () => live.current.flushLocalData(),
      newId: () => `eff_${randomUUID()}`,
      online: live.current.connected,
      handover,
      holdMs: () => (live.current.screenReader.current ? UNDO_HOLD_SCREEN_READER_MS : UNDO_HOLD_MS),
    })
    setHold(next)
    return () => next.dispose()
  }, [owner, ui])

  useEffect(() => {
    if (!hold) return
    const stops = [
      hold.register<AnswerPayload>('answer', {
        final: false,
        serverChecks: true,
        stillOpen: (payload) => questionOpen(poolNow(), payload),
        send: async (payload, id) => {
          const named = answerTo(payload.interactionId, payload.answer)
          await definitive(() => answer(payload.sessionId, named, id))
          const pool = poolNow()
          const reply = pool ? await awaitAnswer(pool, id) : { ok: true }
          if (!reply.ok) throw new HoldRefused(refusalWords(reply.reason))
        },
      }),
      hold.register<MessagePayload>('reply', messageKind(api, poolNow, false)),
      // What an offer's button asks the agent to do (merge, close, delete) is not known here, so
      // every offer counts as one that cannot be taken back.
      hold.register<MessagePayload>('offer', messageKind(api, poolNow, true)),
      hold.register<MergePayload>('merge', {
        final: true,
        stillOpen: ({ issueId }) => {
          const pool = poolNow()
          if (!pool || poolBooting(pool)) return undefined
          return pool.tables.issue.has(issueId) && !here(pool.model('issue', issueId))?.landedAt
        },
        closedReason: 'the task was already merged, or is gone',
        send: async ({ issueId }, id) => {
          await definitive(() =>
            createEffectOnce(api, issueMergeEffect({ effectId: id, issueId }), {
              action: 'merge the task',
            }),
          )
        },
      }),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [hold, api, answer, poolNow])

  // Sending does not use the live connection; `followApp` says when that connection counts.
  const app = useRef<ReturnType<typeof followApp> | null>(null)
  useEffect(() => {
    if (!hold) return
    const following = followApp(
      hold,
      AppState,
      (work) => withBackgroundTime('undo-hold', work),
      live.current.connected,
    )
    app.current = following
    return () => following.stop()
  }, [hold])
  useEffect(() => app.current?.connected(connected), [connected])

  // A late send waits for the question's own record; look again when questions arrive.
  useEffect(() => {
    if (!hold || !pool) return
    return reaction(
      () => [poolBooting(pool), pool.tables.pendingInteraction.size, pool.tables.session.size],
      () => hold.recheck(),
      { fireImmediately: true },
    )
  }, [hold, pool])

  return <HoldContext.Provider value={hold}>{children}</HoldContext.Provider>
}

/** Everything that is held, for the bar. */
export function useHeldSends(): { hold: UndoHold | null; entries: readonly HeldSend[] } {
  const hold = useContext(HoldContext)
  const entries = useSyncExternalStore(
    hold?.subscribe ?? never,
    hold?.getSnapshot ?? nothing,
    hold?.getSnapshot ?? nothing,
  )
  return { hold, entries }
}

export interface Held {
  /** Choose one of the agent's answers, or skip. */
  answer(input: AnswerPayload & { message: string }): boolean
  /** The person's own words, sent to the agent that asked. */
  reply(input: Omit<MessagePayload, 'offerCreatedAt'> & { message: string }): boolean
  /** Press a button on an agent's offer. */
  offer(input: MessagePayload & { offerCreatedAt: string; message: string }): boolean
  /** Merge the task's branch into its parent branch. */
  merge(input: MergePayload & { message: string }): boolean
  /** The person has decided this and it is held or on its way. */
  isDeciding(subject: string): boolean
}

/** Subjects, for `isDeciding`. */
export const heldSubject = {
  question: (interactionId: string) => `question:${interactionId}`,
  offer: (sessionId: SessionId, createdAt: string) => `offer:${sessionId}:${createdAt}`,
  merge: (issueId: IssueId) => `merge:${issueId}`,
} as const

/**
 * Decide with Undo. Each returns false when that question was already decided and is on its way.
 * `message` is what the bar says, in the person's words: "Answer: Keep the edit".
 */
export function useHeld(): Held {
  const { hold, entries } = useHeldSends()
  return useMemo(() => {
    const start = (kind: string, subject: string, { message, ...payload }: { message: string }) => {
      const taken = hold?.hold({ kind, subject, payload, message }) ?? false
      if (taken) haptic.decided()
      return taken
    }
    return {
      answer: (input) => start('answer', heldSubject.question(input.interactionId), input),
      reply: (input) =>
        start(
          'reply',
          input.question
            ? heldSubject.question(input.question.interactionId)
            : `reply:${input.sessionId}`,
          input,
        ),
      offer: (input) =>
        start('offer', heldSubject.offer(input.sessionId, input.offerCreatedAt), input),
      merge: (input) => start('merge', heldSubject.merge(input.issueId), input),
      isDeciding: (subject) =>
        entries.some((entry) => entry.subject === subject && entry.state !== 'refused'),
    }
  }, [hold, entries])
}

/**
 * Before this member leaves the phone (sign out, remove server): says what is still held, and
 * sends or drops it. It is never kept for later, when someone else may be signed in.
 */
export function useSettleHeld(): (leave: () => void, verb: string) => void {
  const { hold } = useHeldSends()
  return (leave, verb) => {
    const unsent = hold?.unsent() ?? []
    if (!hold || unsent.length === 0) {
      leave()
      return
    }
    const discard = {
      text: `Discard and ${verb}`,
      style: 'destructive' as const,
      onPress: () => {
        hold.discardAll()
        leave()
      },
    }
    const list = unsent.map((entry) => entry.message).join('\n')
    Alert.alert('Not sent yet', `${list}\n\nIt will not be sent after you ${verb}.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: `Send, then ${verb}`,
        onPress: () =>
          void hold.sendAll().then((sent) => {
            if (sent) leave()
            else
              Alert.alert('It could not be sent', 'You are still signed in.', [
                { text: 'Cancel', style: 'cancel' },
                discard,
              ])
          }),
      },
      discard,
    ])
  }
}

const nothing = () => NOTHING
const never = () => () => {}

/** A message to the agent, under one id. It goes straight out, never through the outbox: the
 *  outbox would repeat it by itself later, and an offer must not go late unasked. */
function messageKind(
  api: MobileTrpc,
  poolNow: () => MobxPool | null | undefined,
  final: boolean,
): HoldKind<MessagePayload> {
  return {
    final,
    stillOpen: ({ sessionId, question, offerCreatedAt }) => {
      const pool = poolNow()
      if (!pool || poolBooting(pool)) return undefined
      if (question) return questionOpen(pool, question)
      if (!pool.tables.session.has(sessionId)) return false
      if (offerCreatedAt === undefined) return true
      return here(pool.model('session', sessionId))?.offer?.createdAt === offerCreatedAt
    },
    send: async ({ sessionId, text, wake }, id) => {
      const mutationId = `msg_${id.slice('eff_'.length)}`
      const reply = await definitive(() =>
        submitNow<{ ok?: boolean; reason?: string } | null>(
          api,
          wake ? 'sessions.resumeAndSend' : 'sessions.sendText',
          { sessionId, text },
          { mutationId, action: 'send this' },
        ),
      )
      if (reply?.ok === false) throw new HoldRefused(reply.reason ?? 'the agent did not take it')
    },
  }
}

/** The server's code for a refused answer, as the person reads it. Its sentences stay as they are. */
function refusalWords(reason: string | undefined): string {
  if (reason === 'already-answered') return 'it was already answered'
  if (reason === 'expired' || reason === 'unknown-interaction')
    return 'the agent is no longer asking this'
  return reason ?? 'the agent did not take the answer'
}

/** Open, and with the same words and options as when the person chose. */
function questionOpen(
  pool: MobxPool | null | undefined,
  { interactionId, fingerprint }: QuestionRef,
): boolean | undefined {
  if (!pool || poolBooting(pool)) return undefined
  if (!pool.tables.pendingInteraction.has(interactionId)) return false
  const question = here(pool.model('pendingInteraction', interactionId))
  return question?.status === 'asked' && question.fingerprint === fingerprint
}

/** The server's "no" becomes a refusal; anything else stays "not reached". */
async function definitive<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send()
  } catch (error) {
    if (error instanceof Error && error.name === 'SyncSubmitRefusedError')
      throw new HoldRefused(error.message)
    throw error
  }
}

function useScreenReader(): { readonly current: boolean } {
  const on = useRef(false)
  useEffect(() => {
    void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
      on.current = enabled
    })
    const listening = AccessibilityInfo.addEventListener('screenReaderChanged', (enabled) => {
      on.current = enabled
    })
    return () => listening?.remove()
  }, [])
  return on
}
