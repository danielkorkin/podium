import { useContext } from 'react'
import { Platform, ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaInsetsContext } from 'react-native-safe-area-context'
import { HostedSignInButton } from '../components/HostedSignInButton'
import { QrCode } from '../components/icons'
import { AppText } from '../components/kit/AppText'
import { Button } from '../components/kit/Button'
import { TaskSquare, type TaskState } from '../components/kit/TaskSquare'
import { PodiumMark } from '../components/PodiumMark'
import { PressableScale } from '../components/PressableScale'
import { color, space } from '../theme/theme'
import { hostedBuild } from './hosted-build'

export const WELCOME_TITLE = 'Your agents keep working. Step in when one needs you.'

const PAIRING_HELP = 'To get a code, open Settings, then Account, on your computer.'

/** The three squares a person meets on Work, and what each asks of them. */
const SQUARES: readonly { id: string; state: TaskState; title: string; detail: string }[] = [
  {
    id: 'POD-1',
    state: 'needsYou',
    title: 'Needs you',
    detail: 'A question to answer, or work to check.',
  },
  {
    id: 'POD-2',
    state: 'working',
    title: 'Working',
    detail: 'Nothing to do. An agent is on it.',
  },
  {
    id: 'POD-3',
    state: 'stopped',
    title: 'Stopped',
    detail: 'Something went wrong. Open it to see your options.',
  },
]

/**
 * The first screen on a new phone. It teaches the one thing the app is built on, the colored
 * square, and offers the ways in where the thumb is: Podium Cloud, a pairing code, or an address.
 * The web has no hosted callback and no camera, so there the address is the only way in.
 */
export function PairingWelcome({
  cloudAvailable = hostedBuild.cloudAvailable,
  canCancel,
  error,
  onCancel,
  onHostedBegin,
  onScan,
  onManual,
}: {
  cloudAvailable?: boolean
  canCancel: boolean
  error: string | null
  onCancel(): void
  onHostedBegin(): void
  onScan(): void
  onManual(): void
}) {
  const native = Platform.OS !== 'web'
  const cloud = native && cloudAvailable
  // Explicit insets rather than `contentInsetAdjustmentBehavior`: the content
  // grows to fill the screen so the choices sit at the bottom, and automatic
  // insets are added ON TOP of that height, pushing the last line off-screen.
  // The context (not `useSafeAreaInsets`) so a missing provider costs the
  // inset, not the first screen a new user ever sees.
  const insets = useContext(SafeAreaInsetsContext)
  return (
    // The top inset sits outside the scroll area, so nothing scrolls under the status bar.
    <View style={[styles.root, { paddingTop: insets?.top ?? 0 }]}>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: space.lg,
            paddingBottom: (insets?.bottom ?? 0) + space.lg,
          },
        ]}
      >
        {canCancel ? (
          <PressableScale
            style={styles.cancel}
            onPress={onCancel}
            accessibilityRole="button"
            accessibilityLabel="Cancel server setup"
          >
            <AppText strong>Cancel</AppText>
          </PressableScale>
        ) : null}

        <View style={styles.intro}>
          <PodiumMark />
          <AppText variant="title" accessibilityRole="header">
            {WELCOME_TITLE}
          </AppText>
          <AppText tone="dim">
            On Work, each task has a square. Its color tells you what to do.
          </AppText>
          <View style={styles.squares}>
            {SQUARES.map(({ id, state, title, detail }) => (
              <View
                key={state}
                style={styles.square}
                accessible
                accessibilityLabel={`${title}. ${detail}`}
              >
                <TaskSquare id={id} state={state} size={44} />
                <View style={styles.words}>
                  <AppText strong>{title}</AppText>
                  <AppText variant="callout" tone="dim">
                    {detail}
                  </AppText>
                </View>
              </View>
            ))}
          </View>
        </View>

        <View style={styles.actions}>
          {/* First in the actions, not after the help text: at the bottom of a
            screen-filling scroll view a rejected pairing link's error sat below
            the fold, so the link looked ignored (POD-2364). */}
          {error ? (
            <AppText
              selectable
              variant="callout"
              tone="red"
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
            >
              {error}
            </AppText>
          ) : null}
          {cloud ? <HostedSignInButton variant="primary" onBegin={onHostedBegin} /> : null}
          {native ? (
            <Button
              kind={cloud ? 'secondary' : 'primary'}
              label="Scan pairing code"
              icon={QrCode}
              onPress={onScan}
            />
          ) : null}
          <Button
            kind={native ? 'plain' : 'primary'}
            label="Enter server address"
            onPress={onManual}
          />
          <AppText variant="footnote" tone="dim" style={styles.help}>
            {native ? PAIRING_HELP : 'Use the address of the Podium server you run.'}
          </AppText>
        </View>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.bg },
  content: {
    flexGrow: 1,
    justifyContent: 'space-between',
    gap: space.xl,
    paddingHorizontal: space.xl,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
  cancel: { alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center' },
  intro: { flexGrow: 1, justifyContent: 'center', gap: space.md },
  squares: { gap: space.lg, paddingTop: space.md },
  square: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  words: { flex: 1, gap: 2 },
  actions: { gap: space.sm },
  help: { textAlign: 'center' },
})
