import type { SavedPromptModel } from '@podium/client-graph/models'
import type { MobxPool } from '@podium/client-graph/pool'
import { offeredPrompts, promptAuthors, promptPreview } from '@podium/client-graph/saved-prompts'
import { observer } from 'mobx-react-lite'
import { useCallback, useRef, useState } from 'react'
import { FlatList, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { memberDisplayName, useMobileMemberRoster } from '../client/member-roster'
import { useKeyboardHeight } from '../hooks/useKeyboardHeight'
import { color, font, leading, radius, sans, space } from '../theme/theme'
import { BottomSheet } from './BottomSheet'
import { FormSheetBar } from './compose/FormSheetBar'
import { Icon } from './Icon'
import { Search } from './icons'
import { listWindow } from './list-window'
import { PressableScale } from './PressableScale'

/** Up to this many need no search, and the sheet is only as tall as they are, near the thumb. */
const FEW = 6

/**
 * The saved prompts this chat offers (POD-85). Mount it to open it; it asks to be unmounted once
 * it has slid away. Picking only: prompts are written in Settings on the web and desktop.
 */
export const SavedPromptsSheet = observer(function SavedPromptsSheet({
  pool,
  sessionId,
  onPick,
  onClosed,
}: {
  pool: MobxPool
  sessionId: string | undefined
  onPick: (text: string) => void
  onClosed: () => void
}) {
  const insets = useSafeAreaInsets()
  const keyboardHeight = useKeyboardHeight()
  const roster = useMobileMemberRoster()
  const [open, setOpen] = useState(true)
  const [query, setQuery] = useState('')
  const picked = useRef<string | null>(null)
  const close = useCallback(() => setOpen(false), [])
  // The field takes the focus only once this modal is gone: iOS gives it no keyboard before that.
  const finish = useCallback(() => {
    const text = picked.current
    picked.current = null
    setTimeout(() => {
      onClosed()
      if (text !== null) onPick(text)
    }, 0)
  }, [onClosed, onPick])

  const offered = offeredPrompts(pool, sessionId)
  // Decided once: a prompt arriving from another device must not reshape an open sheet.
  const [many] = useState(offered.length > FEW)
  const wanted = query.trim().toLocaleLowerCase()
  const shown = wanted
    ? offered.filter((prompt) =>
        `${prompt.name}\n${prompt.text}`.toLocaleLowerCase().includes(wanted),
      )
    : offered

  const row = (prompt: SavedPromptModel, index: number) => (
    <PromptRow
      key={prompt.id}
      prompt={prompt}
      nameOf={(id) => memberDisplayName(roster, id)}
      first={index === 0}
      last={index === shown.length - 1}
      onPress={() => {
        picked.current = prompt.text
        close()
      }}
    />
  )
  const note = (
    <Text style={styles.note}>
      Add and change prompts in Settings, on the web or in the desktop app.
    </Text>
  )

  return (
    <BottomSheet
      visible={open}
      onClose={finish}
      testID="saved-prompts"
      mode={many ? 'detented' : 'fit'}
      openAt="large"
      grouped
      scrollable={!many}
      contentStyle={styles.list}
      head={
        <View style={styles.head}>
          <FormSheetBar title="Saved prompts" onCancel={close} />
          {many ? (
            <View style={styles.searchField}>
              <Icon as={Search} size={15} color={color.textFaint} />
              <TextInput
                accessibilityLabel="Search saved prompts"
                value={query}
                onChangeText={setQuery}
                placeholder="Search"
                placeholderTextColor={color.textMicro}
                returnKeyType="search"
                clearButtonMode="while-editing"
                style={styles.search}
              />
            </View>
          ) : null}
        </View>
      }
      virtualizedContent={
        many
          ? (scrollEnabled) => (
              <FlatList
                style={styles.frame}
                data={shown}
                keyExtractor={(prompt) => prompt.id}
                {...listWindow}
                scrollEnabled={scrollEnabled}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="interactive"
                contentContainerStyle={[
                  styles.list,
                  { paddingBottom: keyboardHeight > 0 ? space.md : insets.bottom + space.md },
                ]}
                renderItem={({ item, index }) => row(item, index)}
                ListEmptyComponent={<Text style={styles.note}>No matching prompts.</Text>}
                ListFooterComponent={note}
              />
            )
          : undefined
      }
    >
      {many ? null : shown.map(row)}
      {many ? null : note}
    </BottomSheet>
  )
})

const PromptRow = observer(function PromptRow({
  prompt,
  nameOf,
  first,
  last,
  onPress,
}: {
  prompt: SavedPromptModel
  nameOf: (id: string) => string
  first: boolean
  last: boolean
  onPress: () => void
}) {
  // Somebody else may have written a project's prompt, so it says who.
  const shared = prompt.repoId === null ? null : `This project · ${promptAuthors(prompt, nameOf)}`
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={shared ? `${prompt.name}, ${shared}` : prompt.name}
      accessibilityHint="Puts it in the message box"
      scaleTo={0.99}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        first && styles.first,
        last && styles.last,
        pressed && styles.pressed,
      ]}
    >
      <Text style={styles.name} numberOfLines={1}>
        {prompt.name}
      </Text>
      <Text style={styles.preview} numberOfLines={2}>
        {promptPreview(prompt.text)}
      </Text>
      {shared ? (
        <Text style={styles.shared} numberOfLines={1}>
          {shared}
        </Text>
      ) : null}
    </PressableScale>
  )
})

const styles = StyleSheet.create({
  head: { gap: space.sm, paddingBottom: space.sm },
  searchField: {
    minHeight: 36,
    marginHorizontal: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 10,
    borderRadius: 10,
    backgroundColor: color.quaternaryFill,
  },
  search: {
    ...sans(400),
    flex: 1,
    minHeight: 36,
    color: color.text,
    fontSize: font.body,
    paddingRight: 8,
  },
  frame: { flex: 1 },
  list: { paddingHorizontal: space.lg },
  row: {
    minHeight: 56,
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    backgroundColor: color.groupedCard,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: color.border,
  },
  first: { borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card },
  last: {
    borderBottomLeftRadius: radius.card,
    borderBottomRightRadius: radius.card,
    borderBottomWidth: 0,
  },
  pressed: { backgroundColor: color.surfacePressed },
  name: { ...sans(500), color: color.text, fontSize: font.body },
  preview: {
    ...sans(400),
    color: color.textDim,
    fontSize: font.small,
    lineHeight: leading(font.small),
  },
  shared: { ...sans(400), color: color.textFaint, fontSize: font.tiny },
  note: {
    ...sans(400),
    color: color.textFaint,
    fontSize: font.tiny,
    lineHeight: leading(font.tiny),
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
})
