import { StyleSheet, Text, View } from 'react-native'
import type { AgentSwitch } from '../lib/use-agent-switch'
import { color, font, leading, sans, space } from '../theme/theme'
import { PressableScale } from './PressableScale'

const ACTION = { undo: 'Undo', cancel: 'Cancel', open: 'Open' } as const

/**
 * The line above the composer's field (POD-137): where the next message goes, how a change is
 * getting on, and why it was not made. The words are the web's (`agentSwitchNotice`).
 */
export function AgentSwitchNoticeLine({ change }: { change: Pick<AgentSwitch, 'notice' | 'act'> }) {
  const { notice } = change
  if (!notice) return null
  const failed = notice.kind === 'failed'
  return (
    <View testID={`agent-switch-${notice.kind}`} style={styles.row}>
      <Text
        accessibilityRole={failed ? 'alert' : 'text'}
        accessibilityLiveRegion={failed ? 'assertive' : 'polite'}
        style={styles.text}
      >
        <Text style={[styles.title, failed && styles.failed]}>{notice.title}</Text> {notice.detail}
      </Text>
      {notice.action ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={ACTION[notice.action]}
          onPress={change.act}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
        >
          <Text style={styles.actionText}>{ACTION[notice.action]}</Text>
        </PressableScale>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    marginHorizontal: space.xs,
    marginBottom: space.sm,
  },
  text: {
    ...sans(400),
    flex: 1,
    minWidth: 0,
    color: color.textDim,
    fontSize: font.tiny,
    lineHeight: leading(font.tiny),
  },
  title: { ...sans(500), color: color.accentTint },
  failed: { color: color.dangerText },
  action: { minHeight: 28, marginTop: -4, justifyContent: 'center' },
  actionText: { ...sans(500), color: color.text, fontSize: font.tiny },
  pressed: { opacity: 0.55 },
})
