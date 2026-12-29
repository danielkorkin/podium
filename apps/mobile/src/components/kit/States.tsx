import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { color, radius, space } from '../../theme/theme'
import { Icon } from '../Icon'
import { type AppIcon, WifiOff } from '../icons'
import { AppText } from './AppText'
import { Button } from './Button'
import { Surface } from './Surface'
import { useScaled } from './use-scaled'

/**
 * The phone has no connection to the server, and what is on the screen is what it had saved.
 * Goes at the top of the content of every screen that shows live work.
 */
export function OfflineNotice({
  since,
  connecting = false,
}: {
  /** A clock time such as "9:40", when it is known. */
  since?: string
  /** Trying now, just after opening or coming back: the same place, calmer words. */
  connecting?: boolean
}) {
  const scaled = useScaled()
  const head = connecting ? 'Connecting.' : since ? `Offline since ${since}.` : 'Offline.'
  const rest = connecting
    ? 'This is what was saved.'
    : 'This is what was saved. Answers send when you’re back.'
  return (
    <Surface
      kind="raised"
      corner={radius.button}
      accessible
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      accessibilityLabel={`${head} ${rest}`}
      style={styles.notice}
    >
      <Icon as={WifiOff} size={scaled(20)} color={color.text} />
      <AppText variant="callout" style={styles.grow}>
        <AppText variant="callout" strong>
          {head}
        </AppText>{' '}
        {rest}
      </AppText>
    </Surface>
  )
}

/** Nothing to show, and that is fine. Say what will appear here; offer the next step if any. */
export function EmptyState({
  title,
  body,
  icon,
  action,
}: {
  title: string
  body?: string
  icon?: AppIcon
  action?: { label: string; onPress: () => void }
}) {
  const scaled = useScaled()
  return (
    <View style={styles.empty}>
      {icon ? <Icon as={icon} size={scaled(32)} color={color.textDim} /> : null}
      <AppText variant="title3" accessibilityRole="header" style={styles.center}>
        {title}
      </AppText>
      {body ? (
        <AppText variant="callout" tone="dim" style={styles.center}>
          {body}
        </AppText>
      ) : null}
      {action ? (
        <Button label={action.label} onPress={action.onPress} style={styles.action} />
      ) : null}
    </View>
  )
}

/** It could not be loaded. Says why in plain words and always offers a way on. */
export function FailedState({
  title,
  body,
  onRetry,
}: {
  title: string
  body?: string
  onRetry?: () => void
}) {
  return (
    <View accessibilityRole="alert">
      <EmptyState
        title={title}
        {...(body ? { body } : {})}
        {...(onRetry ? { action: { label: 'Try again', onPress: onRetry } } : {})}
      />
    </View>
  )
}

/**
 * Still loading and nothing is saved: the shape of the list, without a shimmer. Only for a first
 * load. When there is saved data, show that instead.
 */
export function LoadingRows({ rows = 4, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <Surface accessible accessibilityLabel={label} accessibilityState={{ busy: true }} aria-busy>
      {Array.from({ length: rows }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: identical placeholders
        <View key={index} style={styles.loadingRow}>
          <View style={styles.loadingSquare} />
          <View style={styles.loadingText}>
            <View style={[styles.loadingLine, { width: index % 2 ? '58%' : '72%' }]} />
            <View style={[styles.loadingLine, styles.loadingShort]} />
          </View>
        </View>
      ))}
    </Surface>
  )
}

/** Padding every scrolling screen shares. */
export function ScreenBody({ children }: { children: ReactNode }) {
  return <View style={styles.body}>{children}</View>
}

const styles = StyleSheet.create({
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  grow: { flex: 1 },
  empty: {
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.xxl,
    paddingVertical: 48,
  },
  center: { textAlign: 'center' },
  action: { marginTop: space.sm },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  loadingSquare: { width: 36, height: 36, borderRadius: 10, backgroundColor: color.raised },
  loadingText: { flex: 1, gap: space.sm },
  loadingLine: { height: 12, borderRadius: 6, backgroundColor: color.raised },
  loadingShort: { width: '36%' },
  body: { paddingHorizontal: space.lg, paddingBottom: space.xl, gap: space.md },
})
