import { useRef } from 'react'
import { type ImageSourcePropType, Platform, StyleSheet, Text, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { useDismissOnRootLeave } from '../navigation/use-dismiss-on-root-leave'
import { color, font, radius, sans, space } from '../theme/theme'
import { ActivityModal as Modal } from './ActivityModal'
import { Icon } from './Icon'
import { Pencil, X } from './icons'
import { useOpenMarkup } from './markup/markup-context'
import { PressableScale } from './PressableScale'
import { ZoomableImage } from './ZoomableImage'

/** One full-screen image over a dimmed ground, closed by its X. Shared by chat
 *  attachments and inline markdown images so both open the same way, and
 *  zoomable like the artifact viewer's images (pinch, double tap, pan). */
export function ImageLightbox({
  visible,
  source,
  label,
  onClose,
  onError,
}: {
  visible: boolean
  source: ImageSourcePropType
  label: string
  onClose(): void
  onError?: () => void
}) {
  useDismissOnRootLeave(onClose, visible)
  const openMarkup = useOpenMarkup()
  const uri =
    source && typeof source === 'object' && !Array.isArray(source) ? source.uri : undefined
  // iOS presents one modal at a time: the editor waits until this one is gone.
  const drawNext = useRef(false)
  const draw = () => {
    if (openMarkup && uri) openMarkup({ uri, label })
  }
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      onDismiss={() => {
        if (drawNext.current) draw()
        drawNext.current = false
      }}
    >
      <GestureHandlerRootView style={styles.lightbox}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Close image"
          onPress={onClose}
          hitSlop={12}
          style={styles.close}
        >
          <Icon as={X} size={22} color={color.text} />
        </PressableScale>
        {openMarkup && uri ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Draw on image"
            onPress={() => {
              if (Platform.OS === 'ios') drawNext.current = true
              else draw()
              onClose()
            }}
            hitSlop={{ top: 12, bottom: 12, left: 12 }}
            style={[styles.close, styles.draw]}
          >
            <Icon as={Pencil} size={16} color={color.text} />
            <Text style={styles.drawText}>Draw</Text>
          </PressableScale>
        ) : null}
        <View style={styles.image}>
          <ZoomableImage source={source} label={label} {...(onError ? { onError } : {})} />
        </View>
      </GestureHandlerRootView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  lightbox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.92)',
  },
  close: {
    position: 'absolute',
    top: 48,
    right: space.lg,
    zIndex: 2,
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: color.surfaceHigh,
  },
  draw: {
    right: space.lg + 38 + space.md,
    width: undefined,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: space.md,
  },
  drawText: { ...sans(600), color: color.text, fontSize: font.small },
  /** Edge to edge: zoomed, the image pans under the close button. */
  image: { width: '100%', height: '100%' },
})
