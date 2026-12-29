/**
 * SAVED PROMPTS ON THE PHONE (POD-85): the real composer and sheet over a real pool.
 * `?count=9` lists more, for the search. `/secret` (POD-132) opens its masked sheet; `?refuse` refuses it.
 *
 *   cd apps/mobile && bunx vite --config vite.saved-prompts-harness.config.ts
 *   node harness/saved-prompts-shots.mjs <outDir>
 */
import { secretMention } from '@podium/client-core/session-secret'
import { fullDevice } from '@podium/client-graph/full-device-fixture'
import { MobxPool } from '@podium/client-graph/pool'
import { offeredPrompts, unfilledPlaces } from '@podium/client-graph/saved-prompts'
import { asRepoId, savedPromptId } from '@podium/model'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { StyleSheet, Text, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { Composer } from '../src/components/Composer'
import { SavedPromptsSheet } from '../src/components/SavedPromptsSheet'
import { color, font, sans } from '../src/theme/theme'

// Reanimated reaches react-native-web's style compiler through `require`, which a vite page has not
// got. It then asks the node itself, so the node answers for the two styles the sheet moves.
Object.assign(HTMLElement.prototype, {
  setNativeProps(this: HTMLElement, { style }: { style: Record<string, unknown> }) {
    if (style.opacity !== undefined) this.style.opacity = String(style.opacity)
    const moved = style.transform as { translateY?: number }[] | undefined
    if (moved) this.style.transform = `translateY(${moved[0]?.translateY ?? 0}px)`
  },
})

const params = new URLSearchParams(location.search)
const repoId = asRepoId('repo-site')
const pool = fullDevice(new MobxPool({ selectedIssueId: null, coarseNow: 0 }))
const TEXTS: [name: string, text: string, by?: string][] = [
  ['Review a change', 'Review {{branch}} for bugs. Look hardest at {{area}}.'],
  ['Explain it simply', 'Explain this to somebody new to the project.'],
  ['Release notes', 'Write the release notes for {{version}}, newest change first.', 'mem_bo'],
  ['Check the copy', 'Read every sentence a customer sees and fix what is unclear.', 'mem_ana'],
]
const count = Number(params.get('count') ?? TEXTS.length)
const at = '2026-01-01T00:00:00Z'
pool.apply({
  type: 'update',
  rows: [
    { kind: 'repo', id: repoId, value: { id: repoId, name: 'website', path: '/src/website' } },
    { kind: 'issue', id: 'iss_1', value: { id: 'iss_1', repoId, seq: 1 } },
    {
      kind: 'session',
      id: 's1',
      value: { sessionId: 's1', issueId: 'iss_1', cwd: '/src/website' },
    },
    ...Array.from({ length: count }, (_, i) => {
      const [name, text, by] = TEXTS[i] ?? [`Prompt ${i + 1}`, 'Look into {{topic}}.']
      const own = `spr_00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`
      const id = savedPromptId(by ? null : 'mem_ana', own)
      const value = {
        ...{ id, repoId: by ? repoId : null, name, text, revision: 1 },
        ...{ createdBy: 'mem_ana', updatedBy: by ?? 'mem_ana', createdAt: at, updatedAt: at },
      }
      return { kind: 'savedPrompt', id, value }
    }),
  ],
} as never)

const Chat = observer(function Chat() {
  const [draft, setDraft] = useState('')
  const [choosing, setChoosing] = useState(false)
  const [picked, setPicked] = useState<{ id: number; text: string } | null>(null)
  return (
    <GestureHandlerRootView style={styles.page}>
      <View style={styles.feed}>
        <Text style={styles.said}>The menu change is in. Anything else before I hand it over?</Text>
      </View>
      <Composer
        placeholder="Message the agent…"
        value={draft}
        onChangeText={setDraft}
        onSend={() => {}}
        takeSecret={async (name) =>
          params.has('refuse')
            ? { problem: 'The machine is offline. Start Podium on it and try again.' }
            : { text: secretMention(name, `/state/session-instructions/s1/secrets/${name}`) }
        }
        onStop={params.has('busy') ? () => {} : undefined}
        attachments={
          { attachments: [], uploading: false, pick: () => {}, ready: () => [] } as never
        }
        leading={
          <Text style={styles.model} numberOfLines={1}>
            Opus 5.6 · high
          </Text>
        }
        prompts={
          offeredPrompts(pool, 's1').length > 0
            ? {
                onOpen: () => setChoosing(true),
                picked,
                unfilled: unfilledPlaces(pool, 's1', draft),
              }
            : undefined
        }
      />
      {choosing ? (
        <SavedPromptsSheet
          pool={pool}
          sessionId="s1"
          onPick={(text) => setPicked((last) => ({ id: (last?.id ?? 0) + 1, text }))}
          onClosed={() => setChoosing(false)}
        />
      ) : null}
    </GestureHandlerRootView>
  )
})

const styles = StyleSheet.create({
  page: { flex: 1, height: '100%', backgroundColor: color.bg },
  feed: { flex: 1, justifyContent: 'flex-end', padding: 20 },
  said: { ...sans(400), color: color.text, fontSize: font.body },
  model: { ...sans(500), color: color.textDim, fontSize: font.tiny },
})

const host = document.getElementById('root')
if (!host) throw new Error('no #root')
createRoot(host).render(<Chat />)
