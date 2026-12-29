/**
 * PLAN MODE, PHOTOGRAPHED (POD-120): the shipping composer with its plan chip, and the card a
 * finished plan opens, over an invented session. No server.
 * `?mode=off|review|auto`, `?plan` opens the card, `?edits` offers to accept every edit;
 * `?press=<test id>` presses one control once it is there; `?theme=dark`, `?compact`.
 * Served by `harness/vite.context-usage.config.ts` at /harness/plan-mode.html.
 */
import { asClientPrincipal } from '@podium/client-core/principal'
import { StoreProvider } from '@podium/client-core/react'
import { pendingInteractionCard } from '@podium/client-core/values'
import { asUserId, type TranscriptItem } from '@podium/model/browser'
import type { PendingInteractionWire } from '@podium/protocol'
import { createRoot } from 'react-dom/client'
import { ChatBlockView } from '@/features/chat/ChatBlockView'
import { PlanApprovalCard } from '@/features/chat/PlanApprovalCard'
import { createSidebarFixture } from '../test/sidebar-fixture'
import { ContextComposerFixture } from './context-composer-fixture'
import { createContextFixture, sample } from './context-usage-fixture'
import '@/index.css'
import '@/styles.css'

const params = new URLSearchParams(location.search)
document.documentElement.dataset.theme = 'podium'
document.documentElement.classList.toggle('dark', params.get('theme') === 'dark')

const fixture = createContextFixture('reported', false, true)
const mode = params.get('mode') ?? 'review'
fixture.pool.apply({
  type: 'update',
  rows: [
    {
      kind: 'session',
      id: fixture.row.sessionId,
      value: {
        ...fixture.row,
        configureFields: ['model', 'effort', 'planMode'],
        ...(mode === 'off' ? {} : { planMode: mode }),
      } as never,
    },
  ],
})
const provider = createSidebarFixture(0, Date.parse(sample.at), true)

const PLAN = `# Stream the export

The export builds the whole file in memory, so a large project runs out of it. It should write each row as it is read.

1. **Read in pages.** \`src/export/rows.ts\` returns an async iterator of 500 rows a page instead of one array.
2. **Write as rows arrive.** \`src/export/csv.ts\` writes each page to the response and waits when the client is slow.
3. **Keep the size limit.** Count bytes while writing, and end with the same message as today when a file passes 200 MB.
4. **Test it.** Cover an empty export, two pages, and an export that passes the limit halfway.

| File | Change |
| --- | --- |
| \`src/export/rows.ts\` | pages instead of one array |
| \`src/export/csv.ts\` | streams, counts bytes |
| \`test/export.test.ts\` | three new cases |

Nothing changes for people who download small exports.`

const ask = {
  id: 'plan-1',
  sessionId: fixture.row.sessionId,
  kind: 'plan-approval',
  payload: { v: 1, plan: PLAN, autoAcceptOffered: params.has('edits') },
  askedAt: sample.at,
  source: 'sdk-callback',
  answerable: 'structured',
} as PendingInteractionWire
const card = pendingInteractionCard(ask)
const items: TranscriptItem[] = [
  { id: 'a', role: 'user', text: 'Make the export stream its rows.', ts: sample.at },
  {
    id: 'b',
    role: 'assistant',
    answer: true,
    text: 'I read the exporter and its callers. Here is how I would do it.',
    ts: sample.at,
  },
]

function Page() {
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
          sessionId={fixture.row.sessionId}
          cwd="/synthetic/project"
          openFile={() => {}}
          httpOrigin="http://offline.invalid"
          onOpenImage={() => {}}
          askLivePending={false}
          onAnswerAsk={async () => {}}
        />
      ))}
      {params.has('plan') && card.plan !== undefined && (
        // The bounds PendingInteractionBar gives it.
        <div className="chat-composer-dock flex max-h-[62dvh] flex-col">
          <PlanApprovalCard
            card={card}
            plan={card.plan}
            sessionId={fixture.row.sessionId}
            answerSession={async () => ({ ok: true }) as never}
          />
        </div>
      )}
      <ContextComposerFixture session={fixture.session} compact={params.has('compact')} />
    </main>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing plan mode root')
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

const press = params.get('press')
if (press) {
  const find = setInterval(() => {
    const control = document.querySelector<HTMLElement>(`[data-testid="${press}"]`)
    if (!control || document.readyState !== 'complete') return
    clearInterval(find)
    // A menu opens on the pointer going down, a button on the click.
    control.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    control.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    control.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }))
    control.click()
  }, 50)
}
