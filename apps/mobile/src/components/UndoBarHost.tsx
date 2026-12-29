import { usePathname } from 'expo-router'
import { useEffect, useRef } from 'react'
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useHeldSends } from '../client/undo-hold'
import { useKeyboardHeight } from '../hooks/useKeyboardHeight'
import { type HeldSend, undoBarFor } from '../lib/undo-hold'
import { haptic } from '../theme/haptics'
import { space } from '../theme/theme'
import { UndoBar } from './kit'
import { OverEverything } from './OverEverything'

const TABS = new Set(['/work', '/issues', '/projects', '/usage', '/search'])
/** The tab bar, and on iOS 26 the New task bar above it. */
const TAB_CHROME = 118

/**
 * The undo bar over every screen: above the tab bar, at the bottom of a pushed screen, and under
 * the header in a chat, where the bottom belongs to the message box. Newest at the bottom.
 */
export function UndoBarHost() {
  const { hold, entries } = useHeldSends()
  const path = usePathname()
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardHeight()
  useAnnounced(entries)
  if (!hold || entries.length === 0) return null
  const chat = /^\/(session|mission)\//.test(path)
  const bottom = keyboard > 0 ? keyboard + space.sm : insets.bottom + space.sm
  return (
    <OverEverything>
      <View
        pointerEvents="box-none"
        style={[
          styles.place,
          chat
            ? { top: insets.top + 52 }
            : { bottom: TABS.has(path) && keyboard === 0 ? insets.bottom + TAB_CHROME : bottom },
        ]}
      >
        {entries.slice(-3).map((entry) => {
          const { message, action } = undoBarFor(entry)
          const discard = { label: 'Discard', onPress: () => hold.discard(entry.id) }
          return (
            <UndoBar
              key={entry.id}
              message={message}
              actions={
                action === 'undo'
                  ? [
                      {
                        label: 'Undo',
                        onPress: () => {
                          if (hold.undo(entry.id)) haptic.threshold()
                        },
                      },
                    ]
                  : action === 'confirm'
                    ? [discard, { label: 'Do it now', onPress: () => void hold.confirm(entry.id) }]
                    : action === 'recover'
                      ? [discard, { label: 'Try again', onPress: () => hold.retry(entry.id) }]
                      : []
              }
            />
          )
        })}
      </View>
    </OverEverything>
  )
}

/** iOS does not read a view that appears by itself, so each new state is said once. */
function useAnnounced(entries: readonly HeldSend[]) {
  const said = useRef(new Set<string>())
  useEffect(() => {
    if (Platform.OS !== 'ios') return
    const current = new Set<string>()
    for (const entry of entries) {
      const key = `${entry.id}:${entry.state}`
      current.add(key)
      if (said.current.has(key) || entry.state === 'sending') continue
      const { message, action } = undoBarFor(entry)
      const hint =
        entry.state === 'held'
          ? `Undo is at the end of the screen for ${Math.round(entry.holdMs / 1000)} seconds.`
          : action
            ? 'Buttons are at the end of the screen.'
            : ''
      AccessibilityInfo.announceForAccessibility(`${message}. ${hint}`)
      if (entry.state === 'refused') haptic.failed()
    }
    said.current = current
  }, [entries])
}

const styles = StyleSheet.create({
  place: { position: 'absolute', left: space.md, right: space.md, gap: space.sm },
})
