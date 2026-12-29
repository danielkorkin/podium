import { FRAME_GONE, useGuardedFrame } from '@podium/client-graph/react/guarded-frame'
import { observer } from 'mobx-react-lite'
import { createElement, type RefObject, useRef } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { color, font, sans, space } from '../theme/theme'

/**
 * A frame on the phone's web page, whose page cannot read what is typed in Podium
 * (packages/client-graph/src/frame-guard.ts). `load` names what the frame shows. Not for the
 * native app, which shows pages in a web view of the system's.
 */
export const GuardedFrame = observer(function GuardedFrame({
  load,
  frame: given,
  ...props
}: {
  load: string
  /** For a caller that talks to the page. */
  frame?: RefObject<HTMLIFrameElement | null>
} & Record<string, unknown>) {
  const own = useRef<HTMLIFrameElement>(null)
  const frame = given ?? own
  const guard = useGuardedFrame(frame, load)
  if (guard.state === 'taken' || guard.state === 'secret')
    return (
      <View style={styles.gone} testID="frame-gone">
        <Text style={styles.text}>{FRAME_GONE[guard.state]}</Text>
        {guard.state === 'taken' ? (
          <Pressable accessibilityRole="button" hitSlop={10} onPress={guard.show}>
            <Text style={styles.show}>Show it again</Text>
          </Pressable>
        ) : null}
      </View>
    )
  const covered = guard.state === 'covered'
  return createElement(
    'div',
    { key: load, style: { position: 'relative', display: 'flex', flex: 1, minHeight: 0 } },
    createElement('iframe', {
      ...props,
      ref: frame,
      tabIndex: covered ? -1 : undefined,
      style: { width: '100%', flex: 1, border: 'none', backgroundColor: '#fff' },
    }),
    covered
      ? createElement('div', {
          'aria-hidden': true,
          'data-testid': 'frame-cover',
          style: { position: 'absolute', inset: 0 },
          onMouseDown: (event: { preventDefault(): void }) => {
            event.preventDefault()
            guard.enter()
          },
        })
      : null,
  )
})

const styles = StyleSheet.create({
  gone: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: space.xl },
  text: { ...sans(400), color: color.textDim, fontSize: font.small, textAlign: 'center' },
  show: { ...sans(600), color: color.accent, fontSize: font.small },
})
