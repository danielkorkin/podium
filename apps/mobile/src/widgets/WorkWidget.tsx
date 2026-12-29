import { Text, VStack } from '@expo/ui/swift-ui'
import { containerBackground, font } from '@expo/ui/swift-ui/modifiers'
import { createWidget, type WidgetEnvironment } from 'expo-widgets'
import { PlatformColor } from 'react-native'

/**
 * PLACEHOLDER that proves the extension; the real widgets come with the design direction
 * (POD-191). iOS remembers placed widgets by this name, so app.json, this file and any later
 * version of the widget keep it.
 */
function WorkWidget(_props: object, _environment: WidgetEnvironment) {
  'widget'
  return (
    <VStack modifiers={[containerBackground(PlatformColor('systemBackground'), 'widget')]}>
      <Text modifiers={[font({ weight: 'semibold', size: 17 })]}>Podium</Text>
      <Text modifiers={[font({ size: 13 })]}>Open the app to see your work</Text>
    </VStack>
  )
}

export const workWidget = createWidget('WorkWidget', WorkWidget)
