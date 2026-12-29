/** Expo Router for the chat-end harness: one task and one session, on a focused screen. */
import { createContext } from 'react'

export * from '../test/conversation-stream-platform'
export const useLocalSearchParams = () => ({
  missionId: 'synthetic-0',
  sessionId: 'synthetic-session-0',
})
const navigation = { addListener: () => () => {}, dispatch() {}, getState: () => undefined }
export const useNavigation = () => navigation
export const useIsFocused = () => true
export const usePreventRemove = () => {}
export const HeaderHeightContext = createContext<number | undefined>(undefined)
export const IsFocusedContext = createContext(true)
export const NavigationContext = createContext(undefined)
export const NavigationRouteContext = createContext(undefined)
export const NavigationContainerRefContext = createContext(undefined)
export const INTERNAL_SLOT_NAME = '__root'
