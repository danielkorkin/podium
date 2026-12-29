import { isStray, MARK_COLORS, type Mark, type MarkTool } from '@podium/client-core/markup'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Platform, StyleSheet, Text, TextInput, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useServerProfile } from '../../client/server-profile-context'
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight'
import type { PickedFile } from '../../lib/composer-media-types'
import { copyMarked, loadMarkupPicture, markedFile } from '../../lib/markup-image'
import type { MarkupPicture, MarkupSource } from '../../lib/markup-image-types'
import { color, font, radius, sans, space } from '../../theme/theme'
import { ActivityModal as Modal } from '../ActivityModal'
import { Icon } from '../Icon'
import {
  type AppIcon,
  ArrowUpRight,
  Circle,
  Pencil,
  Rectangle,
  TextFormat,
  Undo,
  X,
} from '../icons'
import { PressableScale } from '../PressableScale'
import { MarkupStage } from './MarkupStage'

const TOOLS: { tool: MarkTool; label: string; icon: AppIcon }[] = [
  { tool: 'pen', label: 'Draw', icon: Pencil },
  { tool: 'arrow', label: 'Arrow', icon: ArrowUpRight },
  { tool: 'rect', label: 'Rectangle', icon: Rectangle },
  { tool: 'ellipse', label: 'Ellipse', icon: Circle },
  { tool: 'text', label: 'Text', icon: TextFormat },
]

type TextMark = Extract<Mark, { tool: 'text' }>

/**
 * DRAW ON AN IMAGE AND SEND IT TO THE AGENT (POD-80), the phone's version of the
 * web app's editor. The original is never changed: finishing paints the picture
 * and its marks onto a new file and hands that to the prompt.
 */
export function ImageMarkup(props: {
  image: MarkupSource
  /** False when the chat no longer takes the file. */
  onAdd: (file: PickedFile) => boolean
  onClose: () => void
}) {
  // The system's back action must ask as the close button does.
  const leave = useRef(props.onClose)
  return (
    <Modal
      visible
      animationType={Platform.OS === 'web' ? 'none' : 'slide'}
      presentationStyle="fullScreen"
      onRequestClose={() => leave.current()}
    >
      <SafeAreaProvider>
        <GestureHandlerRootView style={styles.fill}>
          <Editor {...props} leaveRef={leave} />
        </GestureHandlerRootView>
      </SafeAreaProvider>
    </Modal>
  )
}

function Editor({
  image,
  onAdd,
  onClose,
  leaveRef,
}: Parameters<typeof ImageMarkup>[0] & { leaveRef: { current: () => void } }) {
  const { profile, bearer } = useServerProfile()
  const server = useRef({ httpOrigin: profile.httpOrigin, bearer })
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardHeight()
  const [picture, setPicture] = useState<MarkupPicture | null>(null)
  const [failed, setFailed] = useState(false)
  const [tool, setTool] = useState<MarkTool>('pen')
  const [ink, setInk] = useState<string>(MARK_COLORS[0].value)
  const [marks, setMarks] = useState<readonly Mark[]>([])
  const [typing, setTyping] = useState<TextMark | null>(null)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toChat, setToChat] = useState(true)

  useEffect(() => {
    let alive = true
    let loaded: MarkupPicture | undefined
    loadMarkupPicture(image, server.current).then(
      (next) => {
        if (!alive) {
          next.release()
          return
        }
        loaded = next
        setPicture(next)
      },
      () => {
        if (alive) setFailed(true)
      },
    )
    return () => {
      alive = false
      loaded?.release()
    }
  }, [image])

  const keepTyped = (): void => {
    if (typing && !isStray(typing)) setMarks([...marks, { ...typing, text: typing.text.trim() }])
    setTyping(null)
  }
  const dirty = marks.length > 0 || Boolean(typing?.text.trim())
  const leave = (): void => {
    if (busy) return
    if (asking) setAsking(false)
    else if (dirty) setAsking(true)
    else onClose()
  }
  leaveRef.current = leave

  const finish = async (): Promise<void> => {
    if (!picture || busy) return
    setError(null)
    setBusy(true)
    try {
      if (toChat) {
        const file = await markedFile(picture, marks, image.label)
        if (!onAdd(file)) {
          setToChat(false)
          setError('That chat no longer takes attachments. Your drawing is still here.')
          return
        }
      } else await copyMarked(picture, marks)
      onClose()
    } catch {
      setError(toChat ? 'The drawing could not be attached.' : 'The drawing could not be copied.')
    } finally {
      setBusy(false)
    }
  }

  const colors = (
    <View style={styles.group} accessibilityLabel="Color">
      {MARK_COLORS.map(({ name, value }) => (
        <PressableScale
          key={value}
          accessibilityRole="button"
          accessibilityLabel={name}
          accessibilityState={{ selected: ink === value }}
          aria-pressed={ink === value}
          onPress={() => {
            setInk(value)
            if (typing) setTyping({ ...typing, color: value })
          }}
          style={styles.tool}
        >
          <View style={[styles.ring, ink === value && styles.ringOn]}>
            <View style={[styles.swatch, { backgroundColor: value }]} />
          </View>
        </PressableScale>
      ))}
    </View>
  )

  return (
    <View
      testID="image-markup"
      style={[
        styles.fill,
        { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, keyboard) },
      ]}
    >
      <View style={styles.header}>
        <View style={styles.heading}>
          <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
            {image.label}
          </Text>
          <Text style={styles.note} numberOfLines={1}>
            The original image is not changed.
          </Text>
        </View>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Close drawing"
          onPress={leave}
          style={styles.tool}
        >
          <Icon as={X} size={20} color={color.text} />
        </PressableScale>
      </View>
      <View style={styles.stage}>
        {picture ? (
          <MarkupStage
            picture={picture}
            label={image.label}
            marks={marks}
            typing={typing}
            tool={tool}
            color={ink}
            disabled={busy || asking}
            onMark={(mark) => {
              setError(null)
              setMarks((now) => [...now, mark])
            }}
            onText={(at, size) => {
              // A press beside open text finishes it; the next press starts another.
              if (typing) keepTyped()
              else setTyping({ tool: 'text', at, size, text: '', color: ink })
            }}
          />
        ) : (
          <View style={styles.waiting}>
            {failed ? (
              <Text style={styles.note}>This image couldn’t be opened for drawing.</Text>
            ) : (
              <ActivityIndicator accessibilityLabel="Loading image" color={color.textDim} />
            )}
          </View>
        )}
      </View>
      <View style={styles.footer}>
        {error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
        {asking ? (
          <>
            <Text accessibilityRole="alert" style={styles.ask}>
              Discard this drawing?
            </Text>
            <View style={styles.row}>
              <PressableScale
                accessibilityRole="button"
                onPress={() => setAsking(false)}
                style={[styles.button, styles.wide]}
              >
                <Text style={styles.buttonText}>Keep drawing</Text>
              </PressableScale>
              <PressableScale
                accessibilityRole="button"
                onPress={onClose}
                style={[styles.button, styles.wide, styles.discard]}
              >
                <Text style={[styles.buttonText, styles.discardText]}>Discard</Text>
              </PressableScale>
            </View>
          </>
        ) : typing ? (
          <>
            <TextInput
              autoFocus
              accessibilityLabel="Text on the image"
              placeholder="Type here"
              placeholderTextColor={color.textFaint}
              autoComplete="off"
              returnKeyType="done"
              // Not controlled: writing the value back while someone types fast moves
              // the caret on iOS and scrambles the letters.
              defaultValue={typing.text}
              onChangeText={(text) => setTyping({ ...typing, text })}
              onSubmitEditing={keepTyped}
              style={styles.input}
            />
            <View style={styles.row}>
              {colors}
              <PressableScale
                accessibilityRole="button"
                onPress={keepTyped}
                style={[styles.button, styles.primary]}
              >
                <Text style={[styles.buttonText, styles.primaryText]}>Done</Text>
              </PressableScale>
            </View>
          </>
        ) : (
          <>
            <View style={styles.row}>
              <View style={styles.group} accessibilityRole="toolbar">
                {TOOLS.map(({ tool: each, label, icon }) => (
                  <PressableScale
                    key={each}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityState={{ selected: tool === each }}
                    aria-pressed={tool === each}
                    onPress={() => setTool(each)}
                    style={[styles.tool, tool === each && styles.toolOn]}
                  >
                    <Icon as={icon} size={20} color={tool === each ? color.text : color.textDim} />
                  </PressableScale>
                ))}
              </View>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel="Undo"
                disabled={marks.length === 0 || busy}
                onPress={() => setMarks((now) => now.slice(0, -1))}
                style={[styles.tool, marks.length === 0 && styles.off]}
              >
                <Icon as={Undo} size={20} color={color.text} />
              </PressableScale>
            </View>
            <View style={styles.row}>
              {colors}
              <PressableScale
                accessibilityRole="button"
                accessibilityState={{ busy, disabled: !dirty || busy }}
                aria-busy={busy}
                disabled={!dirty || busy}
                onPress={() => void finish()}
                style={[styles.button, styles.primary, !dirty && styles.off]}
              >
                {busy ? (
                  <ActivityIndicator size="small" color={color.onAccent} />
                ) : (
                  <Text style={[styles.buttonText, styles.primaryText]}>
                    {toChat ? 'Add to chat' : 'Copy image'}
                  </Text>
                )}
              </PressableScale>
            </View>
          </>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: color.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingLeft: space.lg,
    paddingRight: space.sm,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: color.border,
  },
  heading: { flex: 1, minWidth: 0 },
  title: { ...sans(600), color: color.text, fontSize: font.body },
  note: { ...sans(400), color: color.textDim, fontSize: font.small },
  stage: { flex: 1, minHeight: 0, padding: space.sm, backgroundColor: color.bgSunken },
  waiting: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  footer: {
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  group: { flexDirection: 'row' },
  tool: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.lg,
  },
  toolOn: { backgroundColor: color.fill },
  off: { opacity: 0.4 },
  ring: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    borderWidth: 2,
    borderColor: color.clear,
  },
  ringOn: { borderColor: color.text },
  // The rim keeps Black in sight on a dark ground.
  swatch: {
    width: 22,
    height: 22,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: color.textFaint,
  },
  button: {
    minHeight: 44,
    minWidth: 116,
    paddingHorizontal: space.lg,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.lg,
    backgroundColor: color.fill,
  },
  wide: { flex: 1 },
  buttonText: { ...sans(600), color: color.text, fontSize: font.body },
  primary: { backgroundColor: color.accent },
  primaryText: { color: color.onAccent },
  discard: { backgroundColor: color.danger },
  discardText: { color: '#ffffff' },
  ask: {
    ...sans(600),
    color: color.text,
    fontSize: font.body,
    textAlign: 'center',
    paddingVertical: space.sm,
  },
  error: {
    ...sans(400),
    color: color.dangerText,
    fontSize: font.small,
    paddingHorizontal: space.sm,
  },
  input: {
    ...sans(400),
    minHeight: 44,
    color: color.text,
    fontSize: font.body,
    paddingHorizontal: space.md,
    borderRadius: radius.lg,
    backgroundColor: color.fill,
  },
})
