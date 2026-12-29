import { HStack, Image, Spacer, Text, VStack } from '@expo/ui/swift-ui'
import {
  accessibilityHidden,
  containerBackground,
  dynamicTypeSize,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  minimumScaleFactor,
  multilineTextAlignment,
  resizable,
  widgetAccentedRenderingMode,
} from '@expo/ui/swift-ui/modifiers'
import { createWidget, type WidgetEnvironment } from 'expo-widgets'
import type { ColorValue } from 'react-native'
import { withMark } from './mark'

/**
 * PLACEHOLDER without data, in the look of the Live Activity (`AllWork.tsx`, which also says what
 * a 'widget' function can use). The real widgets come with POD-191. iOS remembers placed widgets
 * by this name, so app.json, this file and any later version of the widget keep it.
 */
function WorkWidget(_props: object, _environment: WidgetEnvironment) {
  'widget'
  const color = (light: string, dark: string, highLight: string, highDark: string) =>
    ({
      dynamic: { light, dark, highContrastLight: highLight, highContrastDark: highDark },
    }) as unknown as ColorValue
  const sheet = color('#ffffff', '#1a1c20', '#ffffff', '#141518')
  const ink = color('#0d0e10', '#f2f3f5', '#000000', '#ffffff')
  const quiet = color('#50535b', '#adb2bb', '#33363c', '#d3d7de')
  return (
    <VStack
      alignment="leading"
      spacing={0}
      modifiers={[
        dynamicTypeSize({ max: 'xxLarge' }),
        frame({
          maxWidth: Number.POSITIVE_INFINITY,
          maxHeight: Number.POSITIVE_INFINITY,
          alignment: 'leading',
        }),
        containerBackground(sheet, 'widget'),
      ]}
    >
      <HStack spacing={8}>
        <Image
          uiImage="podium-mark"
          modifiers={[
            resizable(),
            widgetAccentedRenderingMode('desaturated'),
            frame({ width: 20, height: 20 }),
            accessibilityHidden(),
          ]}
        />
        <Text
          modifiers={[
            font({ textStyle: 'footnote', weight: 'semibold' }),
            foregroundStyle(quiet),
            lineLimit(1),
          ]}
        >
          Podium
        </Text>
      </HStack>
      <Spacer minLength={8} />
      <Text
        modifiers={[
          font({ textStyle: 'headline' }),
          foregroundStyle(ink),
          multilineTextAlignment('leading'),
          lineLimit(3),
          minimumScaleFactor(0.8),
        ]}
      >
        Open the app to see your work
      </Text>
    </VStack>
  )
}

export const workWidget = createWidget('WorkWidget', withMark(WorkWidget))
