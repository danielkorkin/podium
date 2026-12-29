import {
  isOnePasswordReference,
  type SecretOutcome,
  secretHint,
  secretName,
  secretReady,
  secretSource,
} from '@podium/client-core/session-secret'
import type { SessionSecretSource } from '@podium/protocol'
import * as Clipboard from 'expo-clipboard'
import { useCallback, useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, TextInput, View } from 'react-native'
import { color, font, leading, radius, sans, space } from '../theme/theme'
import { BottomSheet } from './BottomSheet'
import { FormSheetBar } from './compose/FormSheetBar'
import { PressableScale } from './PressableScale'

/** To the session's machine, or held for a task that has not started. */
export type TakeSecret = (name: string, source: SessionSecretSource) => Promise<SecretOutcome>

/**
 * THE MASKED FIELD BEHIND `/secret` (POD-132), the web's `SecretForm` as a sheet. Mount it to open
 * it; it asks to be unmounted once it has slid away. The value is the message box's state only
 * because letters typed before this sheet has the keyboard still arrive there.
 */
export function SecretSheet({
  value,
  onChangeValue,
  take,
  held = false,
  onClosed,
}: {
  value: string
  onChangeValue: (value: string) => void
  take: TakeSecret
  /** `take` only holds it: there is no session yet. */
  held?: boolean
  /** The text for the message, or null when nothing was given. */
  onClosed: (text: string | null) => void
}) {
  const [open, setOpen] = useState(true)
  const [typedName, setTypedName] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameField = useRef<TextInput>(null)
  const valueField = useRef<TextInput>(null)
  const pasted = useRef(value !== '').current
  const given = useRef<string | null>(null)
  const shown = useRef(true)
  useEffect(() => {
    shown.current = true
    return () => {
      shown.current = false
    }
  }, [])

  const name = secretName(typedName)
  const reference = isOnePasswordReference(value)
  // A masked field takes one line, which would break a private key: it is held in state instead.
  const lines = value.includes('\n') ? value.trimEnd().split('\n').length : 0
  const ready = secretReady(name, value) && !saving

  const close = useCallback(() => {
    shown.current = false
    setOpen(false)
  }, [])
  // The message box takes the focus only once this modal is gone: iOS gives it no keyboard before.
  const finish = useCallback(() => {
    shown.current = false
    setTimeout(() => onClosed(given.current), 0)
  }, [onClosed])

  const save = async () => {
    if (!ready) return
    const typed = secretSource(value)
    if ('problem' in typed) return setError(typed.problem)
    setSaving(true)
    setError(null)
    const outcome = await take(name, typed.source)
    if (!shown.current) return
    setSaving(false)
    if ('problem' in outcome) return setError(outcome.problem)
    given.current = outcome.text
    close()
  }
  const next = () => {
    if (ready) void save()
    else (value.trim() === '' ? valueField : nameField).current?.focus()
  }
  const paste = async () => {
    const text = await Clipboard.getStringAsync().catch(() => '')
    if (!text || !shown.current) return
    onChangeValue(text)
    if (!typedName) nameField.current?.focus()
  }

  return (
    <BottomSheet
      visible={open}
      onClose={finish}
      testID="secret-sheet"
      accessibilityLabel="Give the agent a secret"
      grouped
      contentStyle={styles.content}
      head={
        <FormSheetBar
          title="Secret"
          onCancel={close}
          confirmLabel="Add"
          confirmAccessibilityLabel="Add to message"
          busyLabel={reference ? 'Waiting…' : 'Saving…'}
          canConfirm={ready}
          busy={saving}
          onConfirm={() => void save()}
        />
      }
    >
      <View style={styles.group}>
        <View style={[styles.row, styles.ruled]}>
          <TextInput
            ref={valueField}
            accessibilityLabel="Value or op:// reference"
            value={lines ? '' : value}
            placeholder={lines ? `${lines} lines pasted` : 'Value or op:// reference'}
            placeholderTextColor={lines ? color.text : color.textMicro}
            onChangeText={onChangeValue}
            secureTextEntry
            autoFocus={!pasted}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            textContentType="none"
            editable={!saving}
            submitBehavior="submit"
            returnKeyType="next"
            onSubmitEditing={next}
            style={styles.input}
          />
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Paste the value"
            disabled={saving}
            onPress={() => void paste()}
            style={styles.paste}
          >
            <Text style={styles.pasteText}>Paste</Text>
          </PressableScale>
        </View>
        <View style={styles.row}>
          <TextInput
            ref={nameField}
            accessibilityLabel="Name"
            value={typedName}
            placeholder="Name, such as STRIPE_KEY"
            placeholderTextColor={color.textMicro}
            onChangeText={setTypedName}
            autoFocus={pasted}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            maxLength={64}
            editable={!saving}
            submitBehavior="submit"
            returnKeyType="done"
            onSubmitEditing={next}
            style={styles.input}
          />
        </View>
      </View>
      {error ? (
        <Text accessibilityRole="alert" style={[styles.note, styles.error]}>
          {error}
        </Text>
      ) : null}
      <Text style={styles.note}>{secretHint(reference, held)}</Text>
    </BottomSheet>
  )
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingBottom: space.md },
  group: { borderRadius: radius.card, backgroundColor: color.groupedCard, overflow: 'hidden' },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingLeft: space.lg },
  ruled: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  input: {
    ...sans(400),
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    color: color.text,
    fontSize: font.body,
    paddingRight: space.md,
  },
  paste: { minHeight: 48, justifyContent: 'center', paddingHorizontal: space.lg },
  pasteText: { ...sans(500), color: color.accentTint, fontSize: font.body },
  note: {
    ...sans(400),
    color: color.textDim,
    fontSize: font.tiny,
    lineHeight: leading(font.tiny),
    paddingHorizontal: space.lg,
    paddingTop: space.md,
  },
  error: { color: color.dangerText },
})
