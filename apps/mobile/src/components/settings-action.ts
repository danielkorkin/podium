import { useRouter } from 'expo-router'
import { useMemo } from 'react'
import { Settings } from './icons'
import type { ScreenAction } from './screen-actions'

/** The gear every tab carries in its header. */
export function useSettingsAction(): readonly (ScreenAction & { onPress: () => void })[] {
  const router = useRouter()
  return useMemo(
    () => [{ label: 'Settings', icon: Settings, onPress: () => router.push('/settings') }],
    [router],
  )
}
