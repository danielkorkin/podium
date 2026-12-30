/** What the Overseer harness has no app around it for (POD-166). */
import type { MobxPool } from '@podium/client-graph/pool'
import { createPoolProjection } from '@podium/client-graph/runtime-pool'
import { Check, ChevronDown } from 'lucide-react'
import { type ReactNode, useMemo, useSyncExternalStore } from 'react'
import { StyleSheet, View } from 'react-native'
import { color } from '../src/theme/theme'
import { SymbolView as BaseSymbol } from './stub-expo-symbols'

let held: MobxPool | null = null
export const showPool = (pool: MobxPool): void => {
  held = pool
}
export const useMobilePool = (): MobxPool | null => held
export function useMobilePoolProjection<T>(read: (pool: MobxPool) => T, empty: T): T {
  const projection = useMemo(() => (held ? createPoolProjection(held, read) : null), [read])
  return useSyncExternalStore(
    projection?.subscribe ?? (() => () => {}),
    projection?.getSnapshot ?? (() => empty),
  )
}
export const useTrpc = () => ({})
export const router = { push: () => {}, back: () => {}, replace: () => {}, canGoBack: () => true }
export const useRouter = () => router
export const useLocalSearchParams = () => ({})

/** Two glyphs the shared stub does not draw. */
export function SymbolView(props: Parameters<typeof BaseSymbol>[0]) {
  const name = typeof props.name === 'string' ? props.name : props.name.web
  const Glyph =
    name === 'expand_more' || name === 'keyboard_arrow_down'
      ? ChevronDown
      : name === 'check'
        ? Check
        : null
  return Glyph ? (
    <Glyph aria-hidden size={props.size ?? 24} color={props.tintColor ?? 'currentColor'} />
  ) : (
    <BaseSymbol {...props} />
  )
}

/** The sheet over the screen, open, without its motion. */
export function BottomSheet(props: {
  visible: boolean
  head?: ReactNode
  footer?: ReactNode
  children?: ReactNode
}) {
  if (!props.visible) return null
  return (
    <View style={styles.scrim}>
      <View style={styles.sheet} testID="sheet">
        {props.head}
        {props.children}
        {props.footer}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  scrim: {
    position: 'fixed' as 'absolute',
    inset: 0,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  sheet: {
    maxHeight: '80%',
    overflow: 'scroll',
    padding: 16,
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    backgroundColor: color.surface,
  },
})
