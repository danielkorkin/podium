/**
 * GOING ON WITH ANOTHER AGENT OR MODEL, PHOTOGRAPHED (POD-127): the shipping composer menus, the
 * line above the field and the divider in the thread, over an invented session. No server.
 * `?state=armed|model|switching|failed|continued`; none is a composer at rest.
 * Served by `harness/vite.context-usage.config.ts` at /harness/agent-switch.html.
 */
import { asClientPrincipal } from '@podium/client-core/principal'
import { StoreProvider } from '@podium/client-core/react'
import type { AgentSwitchChoice } from '@podium/client-core/spawn-agent'
import { agentSwitchNotice } from '@podium/client-core/values'
import { asSessionId, asUserId, Inventory, type TranscriptItem } from '@podium/model/browser'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ChatBlockView } from '@/features/chat/ChatBlockView'
import type { AgentSwitch } from '@/features/chat/use-agent-switch'
import { createSidebarFixture } from '../test/sidebar-fixture'
import { ContextComposerFixture } from './context-composer-fixture'
import { createContextFixture, sample } from './context-usage-fixture'
import '@/index.css'
import '@/styles.css'

const params = new URLSearchParams(location.search)
document.documentElement.dataset.theme = 'podium'
document.documentElement.classList.toggle('dark', params.get('theme') === 'dark')
const state = params.get('state')

const fixture = createContextFixture('reported', false, true)
const login = { state: 'in' as const }
fixture.pool.apply({
  type: 'update',
  rows: [
    {
      kind: 'machine',
      id: fixture.row.machineId,
      value: {
        id: fixture.row.machineId,
        name: 'Synthetic machine',
        serviceAssignment: { server: false, agentExecution: true },
        inventory: Inventory.parse({
          os: 'linux',
          arch: 'x64',
          runtimeDrivers: [],
          agents: ['codex', 'claude-code', 'grok'].map((kind) => ({
            kind,
            installed: true,
            login,
          })),
        }),
      } as never,
    },
  ],
})
fixture.live.condition(fixture.row.machineId, {
  online: true,
  since: null,
  availability: { daemon: true, server: false, supervisor: false, epoch: 'fixture' },
})
const provider = createSidebarFixture(0, Date.parse(sample.at), true)
const names: Record<string, string> = { codex: 'Codex', 'claude-code': 'Claude Code', grok: 'Grok' }

const Page = observer(function Page() {
  const [armed, arm] = useState<AgentSwitchChoice | null>(
    state === null || state === 'continued'
      ? null
      : state === 'model'
        ? { agentKind: 'codex', model: 'demo-small' }
        : { agentKind: 'claude-code' },
  )
  const going = state === 'switching'
  const done = state === 'continued'
  const change: AgentSwitch = {
    armed,
    arm,
    busy: going,
    act: () => arm(null),
    send: async () => false,
    notice: agentSwitchNotice({
      sessionId: fixture.row.sessionId,
      agentKind: 'codex',
      agentName: 'Codex',
      armed,
      record: going
        ? { id: 'eff_1', status: 'pending', inFlight: true, input: armed }
        : done
          ? {
              id: 'eff_1',
              status: 'succeeded',
              inFlight: false,
              input: { agentKind: 'claude-code' },
              result: { sessionId: 'next' },
            }
          : undefined,
      sending: false,
      problem: state === 'failed' && armed ? 'Claude Code is not installed on that machine.' : null,
      turnActive: going,
      nameOf: (choice) =>
        choice.agentKind === 'codex' && choice.model
          ? 'Demo Small'
          : (names[choice.agentKind] ?? choice.agentKind),
    }),
  }
  const items: TranscriptItem[] = [
    { id: 'a', role: 'user', text: 'Make the export stream its rows.', ts: sample.at },
    {
      id: 'b',
      role: 'assistant',
      answer: true,
      text: 'The export now streams. The size limit is still open.',
      ts: sample.at,
    },
    {
      id: 'continued:next',
      role: 'system',
      systemKind: 'continued',
      text: 'Continued with Claude',
      ts: sample.at,
    },
    { id: 'c', role: 'user', text: 'Finish the size limit, please.', ts: sample.at },
  ]
  return (
    <main
      className="mx-auto flex min-h-screen w-full max-w-[48rem] flex-col justify-end gap-5 bg-background px-6 pb-10 pt-8 text-foreground"
      data-prompt-bounds
    >
      {items.map((item, index) => (
        <ChatBlockView
          key={item.id}
          block={{ item }}
          index={index}
          highlighted={false}
          dimmed={false}
          sessionId={asSessionId('next')}
          cwd="/synthetic/project"
          openFile={() => {}}
          httpOrigin="http://offline.invalid"
          onOpenImage={() => {}}
          askLivePending={false}
          onAnswerAsk={async () => {}}
        />
      ))}
      <ContextComposerFixture
        session={fixture.session}
        compact={params.has('compact')}
        change={change}
      />
    </main>
  )
})

const root = document.getElementById('root')
if (!root) throw new Error('Missing agent switch root')
createRoot(root).render(
  <StoreProvider
    principal={asClientPrincipal(asUserId('fixture-operator'))}
    config={{ httpOrigin: 'http://offline.invalid', wsClientUrl: 'ws://offline.invalid' }}
    api={provider.api}
    createReplicaFn={() => provider.replica}
    networkEnabled={false}
    onFatalError={(message) => {
      throw new Error(message)
    }}
    attachRuntime={(owner) => {
      owner.attachPool(fixture.pool, () => fixture.pool.dispose())
    }}
  >
    <Page />
  </StoreProvider>,
)
