import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { FormSheetBar } from './FormSheetBar'
import type { FormSheetHeaderProps } from './form-sheet-header.types'

/**
 * Web/Android fallback. iOS uses native navigation bar items in the sibling.
 * Here the route sheet fills the screen, so its bar clears the status bar.
 */
export function FormSheetHeader(props: FormSheetHeaderProps) {
  const { top } = useSafeAreaInsets()
  return (
    <View testID="form-sheet-header" style={{ paddingTop: top }}>
      <FormSheetBar {...props} />
    </View>
  )
}
