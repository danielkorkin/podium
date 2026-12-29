/**
 * GOING ON WITH ANOTHER AGENT OR MODEL, ON THE PHONE (POD-137): the real composer, sheet, notice
 * line and hook over a real store, with no server. A sent switch waits as a pending record;
 * `?refuse` has the server refuse it.
 *
 *   cd apps/mobile && bunx vite --config vite.agent-switch-harness.config.ts
 *   node harness/agent-switch-shots.mjs <outDir>
 */
import { knownReading } from '@podium/client-core/live'
import { asClientPrincipal } from '@podium/client-core/principal'
import { StoreProvider } from '@podium/client-core/react'
import { fullDevice } from '@podium/client-graph/full-device-fixture'
import type { MobxPool } from '@podium/client-graph/pool'
import { asSessionId, asUserId } from '@podium/model/browser'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { StyleSheet, Text, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { createStreamFixture } from '../../web/test/conversation-stream-driver'
import { attachMobilePool, useMobilePool } from '../src/client/mobile-pool'
import type { MobileTrpc } from '../src/client/trpc'
import { AgentSwitchNoticeLine } from '../src/components/AgentSwitchNoticeLine'
import { Composer } from '../src/components/Composer'
import { ComposerModelLabel } from '../src/components/ComposerModelLabel'
import { SessionSwitchSheet } from '../src/components/SessionSwitchSheet'
import { useAgentSwitch } from '../src/lib/use-agent-switch'
import { color, font, sans } from '../src/theme/theme'

// Reanimated has no style compiler on a vite page: the node answers for what the sheet moves.
Object.assign(HTMLElement.prototype, {
  setNativeProps(this: HTMLElement, { style }: { style: Record<string, unknown> }) {
    if (style.opacity !== undefined) this.style.opacity = String(style.opacity)
    const moved = style.transform as { translateY?: number }[] | undefined
    if (moved) this.style.transform = `translateY(${moved[0]?.translateY ?? 0}px)`
  },
})

const query = new URLSearchParams(location.search)
const source = createStreamFixture()
const { fixture, errors } = source
const sessionId = asSessionId(source.id)
let pool: MobxPool | undefined
const at = new Date().toISOString()

const key = `session:${source.id}`
const record = fixture.records.get(key)
if (!record) throw new Error('no session')
fixture.records.set(key, {
  ...record,
  value: {
    ...(record.value as object),
    agentKind: 'claude-code',
    status: 'live',
    machineId: 'studio',
    observedModel: 'claude-opus-5-5',
    observedEffort: 'high',
    configureFields: query.has('itself') ? ['model', 'effort'] : [],
  },
} as never)

Object.assign(fixture.api, {
  sync: {
    submit: {
      mutate: async ({ input }: { input: { id: string; kind: string; input: object } }) => {
        if (query.has('refuse')) throw new Error('Codex is signed out on studio.')
        pool?.apply({
          type: 'update',
          rows: [
            {
              kind: 'effect',
              id: input.id,
              value: {
                ...{ ...input, sessionId, createdAt: at, updatedAt: at, revision: 1 },
                ...{ cancelRequested: false, effect: { status: 'pending', attempts: 0 } },
              } as never,
            },
          ],
        })
        return {
          ...{ outcome: 'applied', result: { id: input.id }, replayed: false },
          receipt: { feedId: 'f', epoch: 'e', seq: 0 },
        }
      },
    },
  },
})

const Chat = observer(function Chat({ from }: { from: MobxPool }) {
  const session = from.sessionObject(sessionId)
  const [draft, setDraft] = useState('')
  const [switching, setSwitching] = useState(false)
  const change = useAgentSwitch({
    session,
    sessionId,
    active: true,
    turnActive: query.has('busy'),
    onOpenSession: () => {},
  })
  return (
    <GestureHandlerRootView style={styles.page}>
      <View style={styles.feed}>
        <Text style={styles.said}>The export now streams. The size limit is still open.</Text>
      </View>
      <Composer
        placeholder="Message the agent…"
        value={draft}
        onChangeText={setDraft}
        keepOnSend={change.armed !== null}
        sendDisabled={change.busy}
        onSend={(text) => void change.send({ text })}
        onStop={query.has('busy') ? () => {} : undefined}
        attachments={
          { attachments: [], uploading: false, pick: () => {}, ready: () => [] } as never
        }
        header={<AgentSwitchNoticeLine change={change} />}
        leading={
          <ComposerModelLabel
            session={session}
            change={change}
            onPress={() => setSwitching(true)}
          />
        }
      />
      {switching ? (
        <SessionSwitchSheet
          session={session}
          change={change}
          onClosed={() => setSwitching(false)}
        />
      ) : null}
    </GestureHandlerRootView>
  )
})

function Device() {
  const from = useMobilePool()
  if (!from) return null
  if (!pool) {
    pool = from
    if (!from.collections.available) fullDevice(from)
    from.apply({
      type: 'update',
      rows: [
        {
          kind: 'machine',
          id: 'studio',
          value: {
            id: 'studio',
            name: 'studio',
            serviceAssignment: { server: false, agentExecution: true },
            inventory: {
              ...{ os: 'linux', arch: 'x64', runtimeDrivers: [] },
              agents: ['claude-code', 'codex', 'grok'].map((kind) => ({
                ...{ kind, installed: true, login: { state: kind === 'grok' ? 'out' : 'in' } },
              })),
            },
          } as never,
        },
      ],
    })
  }
  return <Chat from={from} />
}

const styles = StyleSheet.create({
  page: { flex: 1, height: '100%', backgroundColor: color.bg },
  feed: { flex: 1, justifyContent: 'flex-end', padding: 20 },
  said: { ...sans(400), color: color.text, fontSize: font.body },
})

const host = document.getElementById('root')
if (!host) throw new Error('no #root')
createRoot(host).render(
  <StoreProvider
    principal={asClientPrincipal(asUserId('operator'))}
    config={{ httpOrigin: 'http://offline.invalid', wsClientUrl: 'ws://offline.invalid' }}
    api={fixture.api as unknown as MobileTrpc}
    networkEnabled={false}
    createReplicaFn={() => source.replica()}
    onFatalError={(error) => errors.push(error)}
    attachRuntime={(runtime) => {
      fixture.bindHub(runtime.services.connection.hub, undefined, runtime.live)
      runtime.live.applyTopic(
        'machine.condition',
        'studio',
        knownReading(
          {
            online: true,
            since: null,
            availability: { daemon: true, server: false, supervisor: false, epoch: 'fixture' },
          } as never,
          Date.now(),
        ),
      )
      return attachMobilePool(runtime, (error) => errors.push(error.message))
    }}
  >
    <Device />
  </StoreProvider>,
)
