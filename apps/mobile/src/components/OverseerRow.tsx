/** THE OVERSEER'S ROW AT THE TOP OF WORK (POD-166): a place, not a task. No number and no count.
 *  It says that away mode is on, and for now that something is blocked on the person
 *  (`overseerBlocked`). iOS draws its own row in the native list: OverseerRow.ios. */
import { overseerBlocked, overseerStatus } from '@podium/client-graph/overseer-screen'
import { useRouter } from 'expo-router'
import { StyleSheet, Text, View } from 'react-native'
import { useMobilePoolProjection } from '../client/mobile-pool'
import { color, font, sans, space } from '../theme/theme'
import { Icon } from './Icon'
import { ChevronRight } from './icons'
import { OverseerMark } from './overseer/OverseerMark'
import { PressableScale } from './PressableScale'

export function OverseerRow() {
  const router = useRouter()
  const status = useMobilePoolProjection(overseerStatus, null)
  const needsYou = useMobilePoolProjection(overseerBlocked, false)
  return (
    <OverseerRowView
      status={status}
      needsYou={needsYou}
      onOpen={() => router.push('/overseer' as never)}
    />
  )
}

export function OverseerRowView({
  status,
  needsYou = false,
  onOpen,
}: {
  status: string | null
  /** In place of the status. */
  needsYou?: boolean
  onOpen: () => void
}) {
  const word = needsYou ? 'Needs you' : status
  return (
    <PressableScale
      testID="overseer-row"
      accessibilityRole="button"
      accessibilityLabel={word ? `Overseer, ${word}` : 'Overseer'}
      onPress={onOpen}
      scaleTo={1}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <OverseerMark size={18} ink={color.textDim} />
      <Text style={styles.name}>Overseer</Text>
      <View style={styles.trail}>
        {word ? (
          <Text style={[styles.word, needsYou && styles.needsYou]} numberOfLines={1}>
            {word}
          </Text>
        ) : null}
        <Icon as={ChevronRight} size={14} color={color.textFaint} />
      </View>
    </PressableScale>
  )
}

const styles = StyleSheet.create({
  row: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
  },
  pressed: { backgroundColor: color.surfacePressed },
  name: { ...sans(500), color: color.text, fontSize: font.small },
  trail: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
  },
  word: { ...sans(400), color: color.textDim, fontSize: font.small, flexShrink: 1 },
  needsYou: { ...sans(500), color: color.needsYouText },
})
