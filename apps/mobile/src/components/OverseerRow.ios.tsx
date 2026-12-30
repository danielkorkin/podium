/** The Overseer's row as a cell of iPhone Work's native list: see OverseerRow. */
import { HStack, Image, RNHostView, Section, Spacer, Text } from '@expo/ui/swift-ui'
import {
  accessibilityElement,
  accessibilityHidden,
  accessibilityIdentifier,
  accessibilityLabel,
  contentShape,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  listRowInsets,
  shapes,
} from '@expo/ui/swift-ui/modifiers'
import { overseerBlocked, overseerStatus } from '@podium/client-graph/overseer-screen'
import { useRouter } from 'expo-router'
import { useWindowDimensions, View } from 'react-native'
import { useMobilePoolProjection } from '../client/mobile-pool'
import { workPaper as paper } from '../screens/work-paper'
import { color } from '../theme/theme'
import { useLiveInk } from '../theme/use-live-ink'
import { listRowPress } from './list-row-press.ios'
import { OverseerMark } from './overseer/OverseerMark'

const MARK = 18

export function OverseerRow() {
  const router = useRouter()
  const status = useMobilePoolProjection(overseerStatus, null)
  const needsYou = useMobilePoolProjection(overseerBlocked, false)
  const word = needsYou ? 'Needs you' : status
  const size = MARK * Math.max(1, useWindowDimensions().fontScale)
  const ink = useLiveInk(color.textDim)
  return (
    <Section>
      <HStack
        spacing={8}
        modifiers={[
          listRowInsets({ leading: 12, trailing: 12, top: 4, bottom: 4 }),
          frame({ minHeight: 36, maxWidth: Infinity, alignment: 'leading' }),
          contentShape(shapes.rectangle()),
          accessibilityElement('ignore'),
          accessibilityIdentifier('overseer-row'),
          accessibilityLabel(word ? `Overseer, ${word}` : 'Overseer'),
          // Last: the native row Button, as on the task rows.
          listRowPress(() => router.push('/overseer' as never)),
        ]}
      >
        <HStack modifiers={[frame({ width: size, height: size }), accessibilityHidden()]}>
          <RNHostView matchContents>
            <View style={{ width: size, height: size }}>
              <OverseerMark size={size} ink={ink} />
            </View>
          </RNHostView>
        </HStack>
        <Text modifiers={[font({ textStyle: 'body' }), foregroundStyle(paper.ink)]}>Overseer</Text>
        <Spacer />
        {word ? (
          <Text
            modifiers={[
              font({ textStyle: 'subheadline' }),
              foregroundStyle(needsYou ? color.needsYouText : paper.secondary),
              lineLimit(1),
            ]}
          >
            {word}
          </Text>
        ) : null}
        <Image
          systemName="chevron.right"
          modifiers={[
            font({ textStyle: 'footnote', weight: 'semibold' }),
            foregroundStyle(paper.tertiary),
            accessibilityHidden(),
          ]}
        />
      </HStack>
    </Section>
  )
}
