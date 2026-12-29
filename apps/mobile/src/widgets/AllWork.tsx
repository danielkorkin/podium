import { HStack, Text, VStack } from '@expo/ui/swift-ui'
import { font, padding } from '@expo/ui/swift-ui/modifiers'
import { createLiveActivity } from 'expo-widgets'
import { ALL_WORK_WIDGET, type AllWorkProps } from './all-work-props'

/**
 * The one Live Activity: every session the member owns, in one card. PLAIN ON PURPOSE; its look
 * comes with the design direction (POD-190).
 *
 * A 'widget' function is compiled to a string and runs inside the widget extension, not in the
 * app. It can use @expo/ui components and its arguments, and nothing else from this module.
 */
function AllWork(props: AllWorkProps) {
  'widget'
  const headline = props.needs
    ? (props.needs.title ?? 'An agent needs you')
    : (props.top?.title ?? 'All agents')
  return {
    banner: (
      <VStack alignment="leading" spacing={4} modifiers={[padding({ all: 16 })]}>
        <Text modifiers={[font({ weight: 'semibold', size: 16 })]}>{headline}</Text>
        <Text modifiers={[font({ size: 14 })]}>
          {`${props.working} working, ${props.waiting} waiting`}
        </Text>
        {props.top ? (
          <Text modifiers={[font({ size: 14 })]}>
            {`${props.top.ref ?? 'Task'}: ${props.top.done} of ${props.top.total} done`}
          </Text>
        ) : null}
      </VStack>
    ),
    compactLeading: <Text>{`${props.working}`}</Text>,
    compactTrailing: <Text>{props.waiting > 0 ? `${props.waiting} waiting` : 'Working'}</Text>,
    minimal: <Text>{`${props.waiting > 0 ? props.waiting : props.working}`}</Text>,
    expandedBottom: (
      <VStack alignment="leading" spacing={4}>
        <Text modifiers={[font({ weight: 'semibold', size: 16 })]}>{headline}</Text>
        <HStack>
          <Text modifiers={[font({ size: 14 })]}>
            {`${props.working} working, ${props.waiting} waiting`}
          </Text>
        </HStack>
      </VStack>
    ),
  }
}

export const allWorkActivity = createLiveActivity<AllWorkProps>(ALL_WORK_WIDGET, AllWork)
