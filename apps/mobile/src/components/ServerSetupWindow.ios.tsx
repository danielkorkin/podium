import { type ReactNode, useEffect } from 'react'
import { Keyboard, StyleSheet, View } from 'react-native'
import { color } from '../theme/theme'
import { OverEverything } from './OverEverything'

/**
 * Server setup over the whole app. The gate sits beside the navigator, so a native modal here is
 * presented by the root view controller, and UIKit ignores that while a sheet such as Settings
 * is up. The overlay belongs to the window instead, so it shows over any sheet and leaves the
 * sheet open for Cancel.
 */
export function ServerSetupWindow({ children }: { children: ReactNode; onRequestClose(): void }) {
  // A modal takes the keyboard from the screen behind it; an overlay does not.
  useEffect(() => Keyboard.dismiss(), [])
  return (
    <OverEverything modal>
      <View style={styles.fill}>{children}</View>
    </OverEverything>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bg },
})
