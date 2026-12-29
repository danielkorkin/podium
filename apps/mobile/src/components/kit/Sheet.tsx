import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { space } from '../../theme/theme'
import { BottomSheet } from '../BottomSheet'
import { type AppIcon, ArrowUp, X } from '../icons'
import { AppText } from './AppText'
import { RoundButton } from './Button'

/**
 * The top of every sheet: close on the left, the title, and the one main action on the right.
 * Sheets that are routes get the same bar from the system through `sheetOptions` in
 * `navigation/native-stack`.
 */
export function SheetHeader({
  title,
  onClose,
  closeLabel = 'Close',
  action,
}: {
  title: string
  onClose: () => void
  closeLabel?: string
  action?: { label: string; icon?: AppIcon; onPress: () => void; disabled?: boolean }
}) {
  return (
    <View style={styles.header}>
      <RoundButton label={closeLabel} icon={X} onPress={onClose} />
      <AppText strong accessibilityRole="header" maxFontSizeMultiplier={1.4} style={styles.title}>
        {title}
      </AppText>
      {action ? (
        <RoundButton
          main
          label={action.label}
          icon={action.icon ?? ArrowUp}
          disabled={action.disabled ?? false}
          onPress={action.onPress}
        />
      ) : (
        <View style={styles.spacer} />
      )}
    </View>
  )
}

/** A sheet that is part of a screen: as tall as its content, with the shared header. */
export function Sheet({
  visible,
  title,
  onClose,
  action,
  children,
}: {
  visible: boolean
  title: string
  onClose: () => void
  action?: Parameters<typeof SheetHeader>[0]['action']
  children: ReactNode
}) {
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      scrollable
      accessibilityLabel={title}
      head={<SheetHeader title={title} onClose={onClose} {...(action ? { action } : {})} />}
    >
      <View style={styles.body}>{children}</View>
    </BottomSheet>
  )
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  title: { flex: 1, textAlign: 'center' },
  spacer: { width: 44 },
  body: { paddingHorizontal: space.lg, paddingBottom: space.lg, gap: space.md },
})
