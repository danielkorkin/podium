import { nameOf, type PreviewComment, pointingHandlers } from '@podium/client-graph/preview-comment'
import { elementFacts } from '@podium/client-graph/preview-comment-text'
import { observer } from 'mobx-react-lite'
import { createElement, useRef } from 'react'
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { color, font, sans, space } from '../theme/theme'

/**
 * COMMENTING ON A PART OF THE APP, ON THE PHONE'S WEB PAGE (POD-9). The layer over the frame and
 * the box are Podium's, as in the desktop pane (`apps/web/src/features/preview`); a finger that
 * moves scrolls the app, and a tap picks.
 */
export const PreviewPointingLayer = observer(function PreviewPointingLayer({
  comment,
}: {
  comment: PreviewComment
}) {
  const handlers = useRef<ReturnType<typeof pointingHandlers>>(undefined)
  handlers.current ??= pointingHandlers(comment)
  const { step, element } = comment
  if (step === 'off') return null
  return createElement(
    'div',
    {
      'data-testid': 'preview-pointing',
      style: { position: 'absolute', inset: 0, overflow: 'hidden', touchAction: 'none' },
      ...(step === 'pointing' ? handlers.current : {}),
    },
    element
      ? createElement('div', {
          'aria-hidden': true,
          'data-testid': 'preview-outline',
          style: {
            position: 'absolute',
            pointerEvents: 'none',
            boxSizing: 'border-box',
            left: element.x,
            top: element.y,
            width: element.width,
            height: element.height,
            border: `2px solid ${color.accent}`,
          },
        })
      : null,
  )
})

/** The picture that goes with the comment, in the place of the app it was taken from. */
export const PreviewStill = observer(function PreviewStill({
  comment,
}: {
  comment: PreviewComment
}) {
  const { picture, sending } = comment
  if (!picture)
    return (
      <View style={styles.still}>
        <Text style={styles.name}>No picture goes with this comment.</Text>
      </View>
    )
  return (
    <View style={styles.still}>
      <Image
        source={{ uri: picture }}
        accessibilityLabel="The element, as it is sent"
        resizeMode="contain"
        style={styles.picture}
      />
      <Pressable
        accessibilityRole="button"
        disabled={sending}
        hitSlop={10}
        onPress={() => comment.setPicture(undefined)}
      >
        <Text style={styles.quiet}>Remove picture</Text>
      </Pressable>
    </View>
  )
})

export const PreviewCommentSheet = observer(function PreviewCommentSheet({
  comment,
}: {
  comment: PreviewComment
}) {
  const { step, element, agent, agents, sending, problem } = comment
  if (step !== 'writing' || !element) return null
  const next = agent && agents[(agents.indexOf(agent) + 1) % agents.length]
  return (
    <View style={styles.sheet} testID="preview-comment">
      <TextInput
        autoFocus
        multiline
        editable={!sending}
        value={comment.text}
        onChangeText={(text) => comment.write(text)}
        accessibilityLabel="Comment"
        placeholder="What should change here?"
        placeholderTextColor={color.textFaint}
        style={styles.input}
      />
      <ScrollView style={styles.facts}>
        {elementFacts(element).map(({ name, value }) => (
          <Text key={name} style={styles.value}>
            <Text style={styles.name}>{name} </Text>
            {value}
          </Text>
        ))}
      </ScrollView>
      {problem ? (
        <Text accessibilityRole="alert" style={styles.problem}>
          {problem}
        </Text>
      ) : null}
      <View style={styles.bar}>
        <Pressable
          accessibilityRole="button"
          accessibilityHint={agents.length > 1 ? 'Chooses the next agent of this task' : undefined}
          disabled={agents.length < 2 || sending}
          style={styles.to}
          onPress={() => next && comment.sendTo(next.id)}
        >
          <Text numberOfLines={1} style={styles.name}>
            {agent
              ? `To ${nameOf(agent)}${agents.length > 1 ? ' (tap to change)' : ''}`
              : 'No agent works on this task yet.'}
          </Text>
        </Pressable>
        <Pressable accessibilityRole="button" hitSlop={10} onPress={() => comment.leave()}>
          <Text style={styles.quiet}>Cancel</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !comment.ready }}
          disabled={!comment.ready}
          hitSlop={10}
          onPress={() => void comment.send()}
        >
          <Text style={[styles.send, !comment.ready && styles.off]}>
            {sending ? 'Sending…' : 'Send'}
          </Text>
        </Pressable>
      </View>
    </View>
  )
})

const styles = StyleSheet.create({
  sheet: {
    gap: space.md,
    padding: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
    backgroundColor: color.bg,
  },
  input: {
    ...sans(400),
    color: color.text,
    // Safari zooms into a box with smaller letters.
    fontSize: 16,
    minHeight: 56,
    maxHeight: 120,
    padding: 0,
  },
  still: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    padding: space.lg,
  },
  picture: { width: '100%', flexShrink: 1, height: 260 },
  facts: { flexGrow: 0, maxHeight: 110 },
  name: { ...sans(400), color: color.textDim, fontSize: font.tiny },
  value: { ...sans(400), color: color.text, fontSize: font.tiny, marginBottom: 2 },
  problem: { ...sans(400), color: color.dangerText, fontSize: font.small },
  bar: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
  to: { flex: 1 },
  quiet: { ...sans(500), color: color.textDim, fontSize: font.small },
  send: { ...sans(600), color: color.accent, fontSize: font.small },
  off: { color: color.textFaint },
})
