/**
 * WHAT A PERSON CAN DO WHEN A SESSION'S PLAN IS USED UP (POD-20): go on with another credential,
 * go on with another agent in a new session, or wait for the reset. Each is one button and
 * nothing is picked for them.
 */

import { useRequestClient, useUi } from '@podium/client-core/react'
import type { MobxPool } from '@podium/client-graph'
import type { LimitAlternative, LimitOffer } from '@podium/commands'
import { type AgentRuntimeState, type SessionId, usageLimitStop } from '@podium/model/browser'
import { Hourglass } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { type JSX, type ReactNode, useCallback, useEffect, useState } from 'react'
import { useWorklistPoolProjection } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import { useClock } from '@/lib/clock-hooks'
import { issueAgentLabel } from '@/lib/issue-agents'
import { type LimitChoice, LimitOfferModel, limitOfferTrigger } from './limit-offer-model'

/** "4:00 AM", with its day when that is not today. */
export function limitTime(at: string, now: number): string {
  const time = new Date(at)
  const clock = time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (time.toDateString() === new Date(now).toDateString()) return clock
  return `${time.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, ${clock}`
}

const nameOf = (way: LimitAlternative): string => way.label ?? 'its own login'

function Left({ way }: { way: LimitAlternative }): JSX.Element | null {
  if (!way.quota) return null
  return (
    <span className="text-text-dim tabular-nums">
      {way.quota.remainingPercent}% left ({way.quota.window})
    </span>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <span className="w-[112px] flex-none text-text-dim">{label}</span>
      {children}
    </div>
  )
}

export function LimitOfferNoticeView({
  offer,
  agentKind,
  now,
  busy = false,
  error,
  onChoose,
  onOpenSession,
}: {
  offer: LimitOffer
  /** The agent this session runs. */
  agentKind: string
  now: number
  busy?: boolean
  error?: string
  onChoose: (choice: LimitChoice) => void
  onOpenSession: (sessionId: SessionId) => void
}): JSX.Element {
  const { continuedIn, waitingUntil } = offer
  const moving = offer.moving === true
  const choosing = !continuedIn && !moving
  const nowhere = offer.credentials.length === 0 && offer.agents.length === 0
  return (
    <section
      aria-label="Plan used up"
      className="flex flex-none flex-col gap-2 border-b border-hairline-soft bg-secondary/50 px-3 py-2.5 type-secondary text-text-dim"
    >
      <div role="status" className="flex items-center gap-2">
        <Hourglass size={13} className="flex-none text-warning" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="font-medium text-text-strong">
            This {issueAgentLabel(agentKind)} plan is used up.
          </span>{' '}
          {offer.resetsAt ? `It resets ${limitTime(offer.resetsAt, now)}.` : offer.text}
          {moving
            ? offer.movingTo
              ? ' Stopping this session, then the new one starts.'
              : ' Stopping this session, then it goes on with the other credential.'
            : null}
          {continuedIn ? ' The work went on in a new session.' : null}
          {choosing && nowhere ? ' No other account or agent on this machine can take over.' : null}
        </span>
        {continuedIn ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => onOpenSession(continuedIn)}
          >
            Open new session
          </Button>
        ) : null}
      </div>
      {choosing && offer.credentials.length > 0 ? (
        <Row label="Continue here on">
          {offer.credentials.map((way) => (
            <Button
              key={way.credentialId ?? 'own-login'}
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => onChoose({ kind: 'credential', credentialId: way.credentialId })}
            >
              {nameOf(way)}
              <Left way={way} />
            </Button>
          ))}
        </Row>
      ) : null}
      {choosing && offer.agents.length > 0 ? (
        <>
          <Row label="New session with">
            {offer.agents.map((way) => (
              <Button
                key={`${way.agentKind}:${way.credentialId ?? 'own-login'}`}
                type="button"
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  onChoose({
                    kind: 'agent',
                    agentKind: way.agentKind,
                    credentialId: way.credentialId,
                  })
                }
              >
                {issueAgentLabel(way.agentKind)}
                {way.label ? ` on ${way.label}` : ''}
                <Left way={way} />
              </Button>
            ))}
          </Row>
          <p className="m-0 text-text-dim">
            This session is stopped first. The new one works in the same folder and starts from a
            summary of the latest messages, not the full conversation.
          </p>
        </>
      ) : null}
      {choosing && waitingUntil ? (
        <Row label="Waiting">
          <span>
            Podium sends one “continue” at {limitTime(waitingUntil, now)}, unless you go on first.
          </span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => onChoose({ kind: 'cancel-wait' })}
          >
            Cancel
          </Button>
        </Row>
      ) : choosing && offer.canWait ? (
        <Row label="Or wait">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => onChoose({ kind: 'wait' })}
          >
            Continue here after the reset
          </Button>
        </Row>
      ) : null}
      {error ? (
        <p role="alert" className="m-0 text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  )
}

interface LimitSession {
  readonly sessionId: SessionId
  readonly agentKind?: string
  readonly agentState?: AgentRuntimeState
}

/** The offer on a session's panel, whichever view it shows. Nothing for a session that is not
 *  stopped on a used-up plan. */
export const LimitOfferNotice = observer(function LimitOfferNotice({
  session,
  onShown,
}: {
  session: LimitSession
  /** Told when the offer appears on screen and when it goes. Must keep its identity. */
  onShown?: (shown: boolean) => void
}): JSX.Element | null {
  const stop = usageLimitStop(session.agentState)
  if (!stop || !session.agentKind || session.agentKind === 'shell') return null
  return (
    <OpenLimitOffer
      key={session.sessionId}
      sessionId={session.sessionId}
      agentKind={session.agentKind}
      onShown={onShown}
    />
  )
})

const OpenLimitOffer = observer(function OpenLimitOffer({
  sessionId,
  agentKind,
  onShown,
}: {
  sessionId: SessionId
  agentKind: string
  onShown: ((shown: boolean) => void) | undefined
}): JSX.Element | null {
  const trpc = useRequestClient<Trpc>()
  const ui = useUi()
  const now = useClock(60_000)
  const [model] = useState(
    () =>
      new LimitOfferModel(
        {
          read: async (id) => await trpc.sessions.limitOffer.query({ sessionId: id }),
          choose: async (input) => await trpc.sessions.continueAfterLimit.mutate(input),
        },
        sessionId,
      ),
  )
  const next = model.offer?.movingTo
  const read = useCallback(
    (pool: MobxPool) => limitOfferTrigger(pool, sessionId, next),
    [sessionId, next],
  )
  const trigger = useWorklistPoolProjection(read, '')
  // biome-ignore lint/correctness/useExhaustiveDependencies: the trigger is why it is read again.
  useEffect(() => {
    void model.load()
  }, [model, trigger])
  // The server is still deciding whether the session waits, and says when to ask once more.
  const offer = model.offer
  useEffect(() => {
    if (offer?.readAgainInMs === undefined) return
    const timer = setTimeout(() => void model.load(), offer.readAgainInMs)
    return () => clearTimeout(timer)
  }, [model, offer])
  // A start that failed before its session existed changes no record held here.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'hidden') void model.load()
    }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [model])
  const shown = Boolean(model.offer)
  useEffect(() => {
    if (!shown) return
    onShown?.(true)
    return () => onShown?.(false)
  }, [shown, onShown])
  if (!model.offer) return null
  return (
    <LimitOfferNoticeView
      offer={model.offer}
      agentKind={agentKind}
      now={now}
      busy={model.busy}
      {...(model.error ? { error: model.error } : {})}
      onChoose={(choice) => void model.choose(choice)}
      onOpenSession={(id) => ui.navigateToSession(id)}
    />
  )
})
