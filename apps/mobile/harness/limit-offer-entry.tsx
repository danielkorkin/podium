/**
 * The phone card of a used-up plan (POD-52), served with vite.limit-offer.config.ts.
 *
 *   ?scene=offer|waiting|moving|continued|nowhere|refused
 */
import { asCredentialId, asSessionId } from '@podium/model'
import { createRoot } from 'react-dom/client'
import { StyleSheet, Text, View } from 'react-native'
import { LimitOfferCardView } from '../src/components/LimitOfferCard'
import { color, font, leading, sans, space } from '../src/theme/theme'

const scene = new URLSearchParams(location.search).get('scene') ?? 'offer'
const NOW = Date.parse('2026-12-28T06:10:00.000Z')
function Offer() {
  const next = asSessionId('00000000-0000-4000-8000-000000000002')
  const readAt = '2026-12-28T06:05:00.000Z'
  const claude = { agentKind: 'claude-code' as const }
  return (
    <LimitOfferCardView
      offer={{
        stop: '2026-12-28T06:10:00.000Z',
        resetsAt: '2026-12-28T09:00:00.000Z',
        canWait: true,
        credentials:
          scene === 'nowhere'
            ? []
            : [
                {
                  ...claude,
                  credentialId: asCredentialId('cred_00000000-0000-4000-8000-000000000001'),
                  label: 'Personal Pro',
                  quota: { remainingPercent: 62, window: '5-hour', readAt },
                },
                {
                  ...claude,
                  credentialId: asCredentialId('cred_00000000-0000-4000-8000-000000000002'),
                  label: 'Team key',
                },
              ],
        agents:
          scene === 'nowhere'
            ? []
            : [
                {
                  agentKind: 'codex',
                  credentialId: null,
                  quota: { remainingPercent: 90, window: 'Weekly', readAt },
                },
                { agentKind: 'grok', credentialId: null },
              ],
        ...(scene === 'waiting' ? { waitingUntil: '2026-12-28T09:01:00.000Z' } : {}),
        ...(scene === 'moving' ? { moving: true, movingTo: next } : {}),
        ...(scene === 'continued' ? { continuedIn: next } : {}),
      }}
      agentKind="claude-code"
      now={NOW}
      {...(scene === 'refused' ? { error: 'That agent is not signed in on this machine.' } : {})}
      onChoose={() => {}}
      onOpenSession={() => {}}
    />
  )
}

function App() {
  return (
    <View style={styles.phone} testID="limit-offer-scene">
      <Text style={styles.prose}>
        The importer now reads both corpora. Next I will rerun the validation and compare the
        counts.
      </Text>
      <Offer />
    </View>
  )
}

const styles = StyleSheet.create({
  phone: { minHeight: 700, padding: space.lg, gap: space.lg, backgroundColor: color.bg },
  prose: { ...sans(400), color: color.body, fontSize: font.body, lineHeight: leading(font.body) },
})

const root = document.getElementById('root')
if (!root) throw new Error('Missing harness root')
createRoot(root).render(<App />)
