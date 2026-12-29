/**
 * WHAT A PERSON CAN DO WHEN A SESSION'S PLAN IS USED UP (POD-20), on the phone (POD-52): go on with
 * another credential, go on with another agent in a new session, or wait for the reset. Each is one
 * button and nothing is picked for them. The words are the web's (`LimitOfferNotice.tsx`).
 *
 * It sits at the transcript's end, where the session stopped.
 */

import { issueAgentLabel } from '@podium/client-core/agent-models'
import { useRequestClient } from '@podium/client-core/react'
import type { MobxPool } from '@podium/client-graph/pool'
import type { LimitAlternative, LimitOffer } from '@podium/commands'
import type { SessionId } from '@podium/model'
import { observer } from 'mobx-react-lite'
import { type ReactNode, useCallback, useEffect, useState } from 'react'
import { AppState, StyleSheet, Text, View } from 'react-native'
import { useConnected } from '../client/hooks'
import { type LimitChoice, LimitOfferModel, limitOfferTrigger } from '../client/limit-offer-model'
import { useMobilePoolProjection } from '../client/mobile-pool'
import { useProjectionFocus } from '../client/projection-focus'
import type { MobileTrpc } from '../client/trpc'
import { useClock } from '../lib/clock-hooks'
import { useContentVisible } from '../lib/visible-content'
import { color, font, leading, radius, sans, space } from '../theme/theme'
import { decisionTile } from './decision-tile'
import { Icon } from './Icon'
import { Hourglass } from './icons'
import type { LimitOfferPlace } from './PendingInteractionBand'
import { PressableScale } from './PressableScale'

/** "4:00 AM", with its day when that is not today. */
export function limitTime(at: string, now: number): string {
  const time = new Date(at)
  const clock = time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (time.toDateString() === new Date(now).toDateString()) return clock
  return `${time.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, ${clock}`
}

const leftOf = (way: LimitAlternative): string | undefined =>
  way.quota ? `${way.quota.remainingPercent}% left (${way.quota.window})` : undefined

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.group}>
      <Text style={styles.label}>{label}</Text>
      {children}
    </View>
  )
}

/** One way on: a full-width row, so a long account name keeps its quota beside it. */
function Way({
  label,
  left,
  disabled = false,
  onPress,
}: {
  label: string
  left?: string
  disabled?: boolean
  onPress: () => void
}) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={left ? `${label}, ${left}` : label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.way, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <Text style={styles.wayText}>{label}</Text>
      {left ? <Text style={styles.left}>{left}</Text> : null}
    </PressableScale>
  )
}

export function LimitOfferCardView({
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
  onOpenSession?: (sessionId: SessionId) => void
}) {
  const { continuedIn, waitingUntil } = offer
  const moving = offer.moving === true
  const choosing = !continuedIn && !moving
  const nowhere = offer.credentials.length === 0 && offer.agents.length === 0
  const facts = [
    offer.resetsAt ? `It resets ${limitTime(offer.resetsAt, now)}.` : offer.text,
    moving
      ? offer.movingTo
        ? 'Stopping this session, then the new one starts.'
        : 'Stopping this session, then it goes on with the other credential.'
      : undefined,
    continuedIn ? 'The work went on in a new session.' : undefined,
    choosing && nowhere ? 'No other account or agent on this machine can take over.' : undefined,
  ].filter(Boolean)
  return (
    <View testID="limit-offer-card" accessibilityLabel="Plan used up" style={styles.card}>
      <View style={styles.heading} accessibilityLiveRegion="polite">
        <View style={styles.mark}>
          <Icon as={Hourglass} size={15} color={color.needsYouText} />
        </View>
        <View style={styles.headingText}>
          <Text style={decisionTile.title}>This {issueAgentLabel(agentKind)} plan is used up.</Text>
          {facts.length > 0 ? <Text style={styles.body}>{facts.join(' ')}</Text> : null}
        </View>
      </View>
      {continuedIn && onOpenSession ? (
        <Way label="Open new session" onPress={() => onOpenSession(continuedIn)} />
      ) : null}
      {choosing && offer.credentials.length > 0 ? (
        <Group label="Continue here on">
          {offer.credentials.map((way) => (
            <Way
              key={way.credentialId ?? 'own-login'}
              label={way.label ?? 'its own login'}
              left={leftOf(way)}
              disabled={busy}
              onPress={() => onChoose({ kind: 'credential', credentialId: way.credentialId })}
            />
          ))}
        </Group>
      ) : null}
      {choosing && offer.agents.length > 0 ? (
        <Group label="New session with">
          {offer.agents.map((way) => (
            <Way
              key={`${way.agentKind}:${way.credentialId ?? 'own-login'}`}
              label={`${issueAgentLabel(way.agentKind)}${way.label ? ` on ${way.label}` : ''}`}
              left={leftOf(way)}
              disabled={busy}
              onPress={() =>
                onChoose({
                  kind: 'agent',
                  agentKind: way.agentKind,
                  credentialId: way.credentialId,
                })
              }
            />
          ))}
          <Text style={styles.note}>
            This session is stopped first. The new one works in the same folder and starts from a
            summary of the latest messages, not the full conversation.
          </Text>
        </Group>
      ) : null}
      {choosing && waitingUntil ? (
        <Group label="Waiting">
          <Text style={styles.body}>
            Podium sends one “continue” at {limitTime(waitingUntil, now)}, unless you go on first.
          </Text>
          <Way label="Cancel" disabled={busy} onPress={() => onChoose({ kind: 'cancel-wait' })} />
        </Group>
      ) : choosing && offer.canWait ? (
        <Group label="Or wait">
          <Way
            label="Continue here after the reset"
            disabled={busy}
            onPress={() => onChoose({ kind: 'wait' })}
          />
        </Group>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  )
}

/** The offer of a session stopped on a used-up plan. The host mounts it only for such a session. */
export const LimitOfferCard = observer(function LimitOfferCard({
  sessionId,
  agentKind,
  onOpenSession,
  onPlace,
}: {
  sessionId: SessionId
  agentKind: string
  onOpenSession?: (sessionId: SessionId) => void
  /** Told where the offer is, as it appears, scrolls and goes. Must keep its identity. */
  onPlace?: (place: LimitOfferPlace) => void
}) {
  const trpc = useRequestClient<MobileTrpc>()
  const connected = useConnected()
  const focused = useProjectionFocus()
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
  const trigger = useMobilePoolProjection(read, '')
  // Read again when a record it depends on changes, the connection returns or the screen is shown.
  // biome-ignore lint/correctness/useExhaustiveDependencies: these are why it is read again.
  useEffect(() => {
    if (focused) void model.load()
  }, [model, trigger, connected, focused])
  // The server is still deciding whether the session waits, and says when to ask once more.
  const offer = model.offer
  useEffect(() => {
    if (offer?.readAgainInMs === undefined) return
    const timer = setTimeout(() => void model.load(), offer.readAgainInMs)
    return () => clearTimeout(timer)
  }, [model, offer])
  // A start that failed before its session existed changes no record held here.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void model.load()
    })
    return () => subscription.remove()
  }, [model])
  const shown = Boolean(model.offer)
  // An unfocused screen counts nothing as visible; the last answer stands until it returns.
  const visible = useContentVisible()
  useEffect(() => {
    if (shown && focused) onPlace?.(visible ? 'on-screen' : 'off-screen')
  }, [shown, focused, visible, onPlace])
  useEffect(() => {
    if (shown) return () => onPlace?.('none')
  }, [shown, onPlace])
  if (!model.offer) return null
  return (
    <LimitOfferCardView
      offer={model.offer}
      agentKind={agentKind}
      now={now}
      busy={model.busy}
      {...(model.error ? { error: model.error } : {})}
      onChoose={(choice) => void model.choose(choice)}
      {...(onOpenSession ? { onOpenSession } : {})}
    />
  )
})

const styles = StyleSheet.create({
  card: { ...StyleSheet.flatten(decisionTile.card), gap: space.md },
  heading: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  // Centred on the title's 20pt first line.
  mark: { height: 20, justifyContent: 'center' },
  headingText: { flex: 1, gap: space.xs },
  body: { ...sans(400), color: color.textDim, fontSize: 14, lineHeight: 20 },
  group: { gap: space.sm },
  label: { ...sans(500), color: color.textDim, fontSize: font.tiny },
  way: {
    minHeight: 44,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    // A wrapping row centres its lines, not only the items within one.
    alignContent: 'center',
    justifyContent: 'space-between',
    columnGap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.control,
    backgroundColor: color.fill,
  },
  wayText: { ...sans(500), color: color.text, fontSize: 14, lineHeight: 20, flexShrink: 1 },
  left: {
    ...sans(400),
    color: color.textDim,
    fontSize: font.tiny,
    fontVariant: ['tabular-nums'],
  },
  note: {
    ...sans(400),
    color: color.textDim,
    fontSize: font.tiny,
    lineHeight: leading(font.tiny, 'prose'),
  },
  error: {
    ...sans(400),
    color: color.dangerText,
    fontSize: font.small,
    lineHeight: leading(font.small),
  },
  pressed: { backgroundColor: color.surfacePressed },
  disabled: { opacity: 0.5 },
})
