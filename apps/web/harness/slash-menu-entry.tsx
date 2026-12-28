/** The shipping composer over a stubbed `session.commands` answer (POD-21): `?theme=light`,
 *  `?compact`, `?width=`, `?state=offline`, `?state=loading`. */
import { asClientPrincipal } from '@podium/client-core/principal'
import { StoreProvider } from '@podium/client-core/react'
import { asMachineId, asSessionId, asUserId } from '@podium/model/browser'
import type { SessionCommandWire } from '@podium/protocol'
import { type ComponentProps, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { attachWorklistPool } from '@/app/store-worklist-pool'
import { ChatComposer } from '@/features/chat/ChatComposer'
import { createSidebarFixture } from '../test/sidebar-fixture'
import '@/index.css'
import '@/styles.css'

const params = new URLSearchParams(location.search)
document.documentElement.dataset.theme = 'podium'
document.documentElement.classList.toggle('dark', params.get('theme') !== 'light')

const command = (
  name: string,
  description: string,
  more: Partial<SessionCommandWire> = {},
): SessionCommandWire => ({
  name,
  kind: 'command',
  description,
  text: `/${name}`,
  scope: 'global',
  source: 'builtin',
  ...more,
})
const skill = (name: string, description: string, more: Partial<SessionCommandWire> = {}) =>
  command(name, description, { kind: 'skill', source: 'folder', ...more })

const COMMANDS: SessionCommandWire[] = [
  command('clear', 'Start a new conversation with empty context'),
  command('compact', 'Free up context by summarizing the conversation so far', {
    argumentHint: '<optional custom summarization instructions>',
  }),
  command('context', 'Show current context usage'),
  command('model', 'Set the AI model for this session', { terminal: true }),
  command('usage', 'Show session cost and plan usage', { terminal: true }),
  skill('code-review', 'Review the current diff for bugs', { source: 'builtin' }),
  skill('deploy-preview', 'Build this branch and put it on a preview address', {
    scope: 'project',
    argumentHint: '[branch]',
  }),
  skill('kit:ship', 'Commit, push and open a pull request', { source: 'plugin', plugin: 'kit' }),
  skill('pdf', 'Read, split, merge and fill in PDF files'),
  skill('release-notes', 'Write release notes from the commits since the last tag', {
    scope: 'project',
  }),
  skill('sheets', 'Read and write spreadsheets', { source: 'account' }),
]

const noop = () => {}
const attachments = {
  attachments: [],
  dragOver: false,
  fileInputRef: { current: null },
  openFilePicker: noop,
  processFiles: async () => {},
  remove: noop,
  clear: noop,
  clearReady: noop,
  uploading: false,
  ready: () => ({ paths: [], legacyPaths: [], refs: [], tags: [], draftArtifacts: [] }),
  dropHandlers: {},
  onPaste: noop,
  onFileInputChange: noop,
} as unknown as ComponentProps<typeof ChatComposer>['attachments']
const session = {
  sessionId: asSessionId('slash-harness'),
  machineId: asMachineId('laptop'),
  cwd: '/repo',
} as ComponentProps<typeof ChatComposer>['session']

function Harness() {
  const taRef = useRef<HTMLTextAreaElement>(null)
  const [draft, setDraft] = useState('')
  const [sent, setSent] = useState<string[]>([])
  return (
    <main
      className={params.has('compact') ? 'chat-compact' : undefined}
      style={{
        width: Number(params.get('width') ?? 720),
        height: 420,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'end',
        background: 'var(--chat-face)',
      }}
    >
      <ol data-testid="sent">
        {sent.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ol>
      <ChatComposer
        taRef={taRef}
        draft={draft}
        onDraftChange={setDraft}
        deliverable
        placeholder="Message the agent…"
        compact={params.has('compact')}
        isMobile={false}
        onSend={() => {
          setSent((all) => [...all, draft])
          setDraft('')
        }}
        voice={{ supported: false, listening: false, toggle: noop } as never}
        attachments={attachments}
        turnRunning={false}
        canInterrupt={false}
        onInterrupt={noop}
        interruptError={null}
        offer={null}
        onOfferAction={async () => {}}
        onOfferDismiss={async () => {}}
        session={session}
        turnError={null}
        transcriptFreshness={null}
        offlineAsOf={null}
        autoFocusKey="slash-harness"
        transcriptSettled
      />
    </main>
  )
}

const fixture = createSidebarFixture(0, 0, true)
const api = {
  ...fixture.api,
  machineQueries: {
    ask: {
      query: async () => {
        if (params.get('state') === 'loading') return new Promise(noop)
        if (params.get('state') === 'offline')
          return { ok: false, reason: 'machine-offline', message: '' }
        return { ok: true, answer: { commands: COMMANDS } }
      },
    },
  },
} as unknown as typeof fixture.api
const root = document.getElementById('root')
if (root)
  createRoot(root).render(
    <StoreProvider
      principal={asClientPrincipal(asUserId('operator'))}
      config={{ httpOrigin: 'http://offline.invalid', wsClientUrl: 'ws://offline.invalid' }}
      api={api}
      createReplicaFn={() => fixture.replica}
      networkEnabled={false}
      onFatalError={(message) => {
        throw new Error(message)
      }}
      attachRuntime={(owner) =>
        attachWorklistPool(owner, (error) => {
          throw error
        })
      }
    >
      <Harness />
    </StoreProvider>,
  )
