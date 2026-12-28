import {
  placeholderNames,
  placeholdersIn,
  type TextRange,
} from '@podium/client-graph/prompt-placeholders'
import { StyleSheet, Text, type TextInput, View } from 'react-native'
import { color, font, radius, sans, space } from '../theme/theme'
import { PressableScale } from './PressableScale'

/**
 * SAVED PROMPTS IN THE FIELD (POD-85). A picked prompt goes in at the cursor, nothing is sent, and
 * its `{{places}}` are named above the field: a phone has no Tab key to step through them, so a
 * tap selects one and typing replaces it.
 */

/** The text with a prompt put in after `selection`, and what to select: its first place, else its end. */
export function insertPrompt(
  text: string,
  selection: TextRange | null,
  prompt: string,
): { readonly text: string; readonly select: TextRange } {
  const at = Math.min(selection?.end ?? text.length, text.length)
  const before = text.slice(0, at)
  const after = text.slice(at)
  // Never glued to the word beside it.
  const lead = /\S$/.test(before) ? ' ' : ''
  const trail = /\S$/.test(prompt) && /^\S/.test(after) ? ' ' : ''
  const start = at + lead.length
  const place = placeholdersIn(prompt)[0] ?? { start: prompt.length, end: prompt.length }
  return {
    text: before + lead + prompt + trail + after,
    select: { start: start + place.start, end: start + place.end },
  }
}

/** Where a tapped name goes: its next place after the selection, else its first. */
export function placeNamed(
  text: string,
  name: string,
  selection: TextRange | null,
): TextRange | null {
  const places = placeholdersIn(text).filter(
    ({ start, end }) => placeholderNames(text.slice(start, end))[0] === name,
  )
  return places.find((place) => place.start >= (selection?.end ?? 0)) ?? places[0] ?? null
}

/**
 * Web only: the cursor, read from the textarea as it loses the focus. `onSelectionChange` is not
 * enough there: React misses a cursor moved without a key or a click.
 */
export function selectionLeft(field: TextInput | null): TextRange | null {
  if (!field || !('selectionStart' in field)) return null
  const { selectionStart: start, selectionEnd: end } = field as unknown as HTMLTextAreaElement
  return { start, end }
}

/** Focus the field with `range` selected. On web the ref is the textarea itself. */
export function selectInField(field: TextInput | null, range: TextRange): void {
  if (!field) return
  field.focus()
  if ('setSelectionRange' in field)
    (field as unknown as HTMLTextAreaElement).setSelectionRange(range.start, range.end)
  else field.setSelection(range.start, range.end)
}

/** Enough to act on without pushing the field off a small screen; the rest follow as these go. */
const SHOWN = 4

/** The places still to fill in, each a tap away. */
export function UnfilledPlaces({
  names,
  onPick,
}: {
  names: readonly string[]
  onPick: (name: string) => void
}) {
  const more = names.length - SHOWN
  return (
    <View style={styles.row} testID="composer-unfilled">
      <Text style={styles.label}>Fill in</Text>
      {names.slice(0, SHOWN).map((name) => (
        <PressableScale
          key={name}
          accessibilityRole="button"
          accessibilityLabel={`Fill in ${name}`}
          onPress={() => onPick(name)}
          hitSlop={{ top: 7, bottom: 7 }}
          style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
        >
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
        </PressableScale>
      ))}
      {more > 0 ? <Text style={styles.label}>+{more} more</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.sm,
    rowGap: 14,
    marginHorizontal: space.xs,
    marginBottom: space.md,
  },
  label: { ...sans(500), color: color.textDim, fontSize: font.tiny },
  chip: {
    minHeight: 30,
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.full,
    backgroundColor: color.accentSoft,
  },
  name: { ...sans(500), color: color.accentTint, fontSize: font.tiny },
  pressed: { opacity: 0.55 },
})
