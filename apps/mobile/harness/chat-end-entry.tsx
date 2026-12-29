/**
 * The end of a phone chat under everything that floats over it (POD-131): the real task or session
 * screen over the real store and pool. `?card=` picks what blocks the session, `?screen=session`
 * the session screen. `chat-end-proof.mjs` presses the last button of each.
 */
import { asClientPrincipal } from '@podium/client-core/principal'
import { StoreProvider } from '@podium/client-core/react'
import { fullDevice } from '@podium/client-graph/full-device-fixture'
import { asUserId } from '@podium/model/browser'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createStreamFixture } from '../../web/test/conversation-stream-driver'
import { markFirstRoute } from '../src/client/first-route'
import { attachMobilePool, useMobilePool } from '../src/client/mobile-pool'
import type { MobileTrpc } from '../src/client/trpc'
import { MissionScreen } from '../src/screens/MissionScreen'
import { SessionScreen } from '../src/screens/SessionScreen'

const query = new URLSearchParams(location.search)
const card = query.get('card') ?? 'limit'
const source = createStreamFixture()
const { fixture, errors } = source
const at = new Date(Date.now() - 60_000).toISOString()
const later = new Date(Date.now() + 3 * 3_600_000).toISOString()
const usedUp = "You've hit your session limit · resets 5am (America/New_York)"
const overflow = 'The turn outgrew the context window.'

const recovery = (reason: string, prompt: string) => ({
  kind: 'recovery',
  answerable: 'keystroke-emulated',
  payload: { v: 1, reason, prompt, offered: ['full-resume', 'abandon'] },
})
const asks: Record<string, object> = {
  limit: recovery('rate-limit', usedUp),
  error: recovery('context-overflow', overflow),
  approval: {
    kind: 'elicitation',
    answerable: 'structured',
    payload: {
      v: 1,
      message: 'Allow access to the project folder?',
      serverName: 'files',
      requestedSchema: { type: 'object', properties: {} },
    },
  },
  question: {
    kind: 'question',
    answerable: 'structured',
    payload: {
      v: 1,
      questions: [
        {
          question: 'Which database?',
          multiSelect: false,
          previewLayout: false,
          options: [{ label: 'Postgres' }, { label: 'SQLite' }],
        },
      ],
    },
  },
}
fixture.records.set('pendingInteraction:ixn_1', {
  entity: 'pendingInteraction',
  entityId: 'ixn_1',
  provenance: { seq: 1 },
  value: {
    ...asks[card],
    id: 'ixn_1',
    sessionId: source.id,
    askedAt: at,
    source: 'protocol',
    status: 'asked',
    fingerprint: 'fp',
  },
} as never)

const sessionKey = `session:${source.id}`
const session = fixture.records.get(sessionKey)!
fixture.records.set(sessionKey, {
  ...session,
  value: {
    ...(session.value as object),
    status: 'live',
    ...(card === 'limit'
      ? {
          agentState: {
            phase: 'errored',
            since: at,
            error: { class: 'rate_limit', retryable: true, detail: usedUp },
          },
        }
      : {
          offer: {
            message: 'Tide tables ready to merge',
            actions: [
              { label: 'Merge', prompt: 'Merge it' },
              { label: 'Send back', prompt: 'Send it back' },
            ],
            createdAt: at,
          },
        }),
  },
})

const chosen: unknown[] = []
Object.assign((fixture.api as unknown as { sessions: object }).sessions, {
  limitOffer: {
    query: async () => ({
      stop: at,
      resetsAt: later,
      waitingUntil: later,
      canWait: true,
      credentials: [
        {
          agentKind: 'claude-code',
          credentialId: 'second',
          label: 'Second account',
          quota: { remainingPercent: 80, window: '5-hour', readAt: at },
        },
      ],
      agents: [{ agentKind: 'codex', credentialId: null }],
    }),
  },
  continueAfterLimit: {
    mutate: async (input: unknown) => {
      chosen.push(input)
      return {}
    },
  },
})
Object.assign(window, { __chosen: chosen, __errors: errors })

function Device({ children }: { children: ReactNode }) {
  const pool = useMobilePool()
  if (!pool) return null
  if (!pool.collections.available) fullDevice(pool)
  return children
}
markFirstRoute()
createRoot(document.getElementById('root')!).render(
  <StoreProvider
    principal={asClientPrincipal(asUserId('operator'))}
    config={{ httpOrigin: 'http://offline.invalid', wsClientUrl: 'ws://offline.invalid' }}
    api={fixture.api as unknown as MobileTrpc}
    networkEnabled={false}
    createReplicaFn={() => source.replica()}
    onFatalError={(error) => errors.push(error)}
    attachRuntime={(runtime) => {
      const hub = runtime.services.connection.hub
      fixture.bindHub(hub, undefined, runtime.live)
      fixture.publishMachines()
      hub.followTranscript = () => ({ refollow() {}, close() {} })
      return attachMobilePool(runtime, (error) => errors.push(error.message))
    }}
  >
    <main style={{ height: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <Device>{query.get('screen') === 'session' ? <SessionScreen /> : <MissionScreen />}</Device>
    </main>
  </StoreProvider>,
)
