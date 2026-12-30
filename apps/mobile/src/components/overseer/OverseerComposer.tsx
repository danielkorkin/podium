/** Writing to the overseer (POD-166): it hears it while the person is away, else the next one does. */
import type { OverseerScreen } from '@podium/client-graph/overseer-screen'
import { observer } from 'mobx-react-lite'
import { Platform, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { color, radius, space } from '../../theme/theme'
import { Icon } from '../Icon'
import { ArrowUp } from '../icons'
import { PressableScale } from '../PressableScale'
import { Problem, words } from './parts'

/** About how many rows the text takes on a phone's width, at most five. */
const webRows = (text: string): number =>
  Math.min(
    5,
    text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 34)), 0),
  )

export const OverseerComposer = observer(function OverseerComposer({
  screen,
  lifted,
}: {
  screen: OverseerScreen
  /** The keyboard is up and already clears the home indicator. */
  lifted: boolean
}) {
  const insets = useSafeAreaInsets()
  const { away } = screen
  const label = away ? 'Write to the Overseer' : 'Leave a note for the next time you go'
  const ready = screen.message.trim() !== '' && screen.pending === null
  return (
    <View style={[styles.dock, { paddingBottom: (lifted ? 0 : insets.bottom) + space.sm }]}>
      {screen.problem?.about === 'write' ? (
        <Problem message={screen.problem.message} />
      ) : screen.messageKept ? (
        <Text style={words.quiet} accessibilityLiveRegion="polite">
          {away
            ? 'Kept. The Overseer reads it as soon as it starts.'
            : 'Kept for the next time you leave.'}
        </Text>
      ) : null}
      <View style={styles.field}>
        <TextInput
          accessibilityLabel={label}
          placeholder={label}
          placeholderTextColor={color.textFaint}
          multiline
          // The browser draws two rows by default and does not grow with the text.
          {...(Platform.OS === 'web' ? { rows: webRows(screen.message) } : {})}
          value={screen.message}
          onChangeText={(text) => screen.setMessage(text)}
          style={[words.input, styles.input]}
        />
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Send"
          accessibilityState={{ disabled: !ready }}
          disabled={!ready}
          haptic
          hitSlop={6}
          onPress={() => void screen.write()}
          style={[styles.send, ready && styles.sendReady]}
        >
          <Icon as={ArrowUp} size={17} color={ready ? color.onAccent : color.textFaint} />
        </PressableScale>
      </View>
    </View>
  )
})

/** One line is as tall as the send button, which a phone draws at its smallest touch size. */
const inputPadding = Platform.select({
  ios: { paddingTop: 11, paddingBottom: 12 },
  android: { paddingTop: 13, paddingBottom: 14 },
  default: { paddingTop: 7, paddingBottom: 7 },
})

const styles = StyleSheet.create({
  dock: { paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.sm },
  field: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.sm,
    padding: 5,
    paddingLeft: space.lg,
    borderRadius: radius.xxl,
    backgroundColor: color.groupedCard,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.border,
  },
  input: { flex: 1, minWidth: 0, maxHeight: 132, ...inputPadding },
  send: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.tertiaryFill,
  },
  sendReady: { backgroundColor: color.accent },
})
