import { StyleSheet, View } from 'react-native'
import { color, radius, space } from '../theme/theme'
import { AppText } from './kit/AppText'
import { PodiumMark } from './PodiumMark'

/**
 * What a long start shows: the mark, what is being loaded, and how far it is when that is known.
 * Never part of a normal start, which opens on saved data (see `client/launch`).
 */
export function BootSplash({
  label = 'Loading',
  detail,
  progress,
}: {
  label?: string
  detail?: string | undefined
  /** Exact measured fraction, or null/undefined when the server has no denominator. */
  progress?: number | null | undefined
} = {}) {
  const measuredProgress =
    progress === null || progress === undefined ? null : Math.max(0, Math.min(1, progress))
  return (
    // `aria-busy` beside `accessibilityState`: react-native-web 0.21 reads only
    // the former, so the web build announced no state at all. [POD-1664]
    <View style={styles.root} accessibilityState={{ busy: true }} aria-busy testID="boot-splash">
      <PodiumMark />
      <AppText variant="callout" tone="dim" style={styles.words}>
        {label}
      </AppText>
      {detail ? (
        <AppText variant="footnote" tone="dim" style={styles.words}>
          {detail}
        </AppText>
      ) : null}
      {measuredProgress !== null ? (
        <View
          style={styles.track}
          // The `aria-` names: react-native-web reads only those, and iOS reads them too.
          role="progressbar"
          aria-label="Workspace loading progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(measuredProgress * 100)}
        >
          <View style={[styles.fill, { width: `${measuredProgress * 100}%` }]} />
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: color.bg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    paddingHorizontal: space.xl,
  },
  words: { textAlign: 'center' },
  track: {
    width: 152,
    height: 4,
    overflow: 'hidden',
    borderRadius: radius.full,
    backgroundColor: color.raised,
  },
  fill: { height: '100%', borderRadius: radius.full, backgroundColor: color.working },
})
