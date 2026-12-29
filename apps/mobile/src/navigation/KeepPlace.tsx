import { useNavigationContainerRef } from 'expo-router'
import { useEffect, useRef } from 'react'
import { useServerProfile } from '../client/server-profile-context'
import { createPlaceKeeper } from './kept-place'

const keeper = createPlaceKeeper()

/** Goes after the navigator, inside the part that is replaced on connecting. See `kept-place.ts`. */
export function KeepPlace() {
  const navigation = useNavigationContainerRef()
  const { profile, activation } = useServerProfile()
  // As this set of screens was opened: `activation` changes just before they are replaced.
  const opened = useRef({
    owner: `${profile.id}:${profile.memberId ?? ''}`,
    connected: activation !== 'offline-cache',
  })
  useEffect(
    () => keeper.mounted(navigation, opened.current.owner, opened.current.connected),
    [navigation],
  )
  return null
}
