import {
  bareSecretCommand,
  editedRange,
  insertSecretText,
  takeSecretCommand,
} from '@podium/client-core/session-secret'
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import type { TextInput } from 'react-native'
import { selectInField } from './composer-prompts'
import { SecretSheet, type TakeSecret } from './SecretSheet'

/**
 * `/secret` IN A PHONE'S MESSAGE BOX (POD-132): every edit passes `keep` BEFORE the draft, which is
 * saved and synced as it is typed. What follows the command goes to the masked sheet instead.
 */
export function useSecretEntry({
  take,
  held,
  text,
  write,
  field,
}: {
  /** Absent: this box has nowhere to put a secret, and `/secret` is ordinary text. */
  take: TakeSecret | undefined
  held?: boolean
  text: string
  write: (text: string) => void
  field: RefObject<TextInput | null>
}): {
  /** The text the draft may hold of `next`. */
  keep: (next: string) => string
  /** `/secret` alone, sent: opens the sheet and answers true, so nothing is sent. */
  ask: () => boolean
  sheet: ReactNode
} {
  const [value, setValue] = useState<string | null>(null)
  const at = useRef(0)
  // Selected once the sheet, which holds the focus, is gone and the field shows this text.
  const back = useRef<{ text: string; caret: number } | null>(null)
  useEffect(() => {
    if (value !== null || back.current?.text !== text) return
    const point = back.current.caret
    back.current = null
    selectInField(field.current, { start: point, end: point })
  }, [text, value, field])

  const keep = (next: string): string => {
    if (!take) return next
    const edit = editedRange(text, next)
    const taken = takeSecretCommand(next, edit.end)
    if (taken) {
      setValue(taken.value)
      if (value === null) at.current = taken.caret
      return value === null ? taken.text : text
    }
    if (value === null) return next
    // Typed on before the sheet had the keyboard: these letters are the secret's too.
    const more = next.slice(edit.start, edit.end)
    setValue((had) => (had ?? '') + more)
    return text
  }
  const ask = (): boolean => {
    const left = take ? bareSecretCommand(text) : null
    if (left === null) return false
    at.current = left.length
    setValue('')
    write(left)
    return true
  }
  const closed = (added: string | null): void => {
    setValue(null)
    const point = Math.min(at.current, text.length)
    // A New task's marker given again: the text already says where it belongs.
    if (added === null || text.includes(added)) {
      back.current = { text, caret: point }
      return
    }
    const next = insertSecretText(text, point, added)
    back.current = { text: next, caret: next.length - (text.length - point) }
    write(next)
  }
  return {
    keep,
    ask,
    sheet:
      take && value !== null ? (
        <SecretSheet
          value={value}
          onChangeValue={setValue}
          take={take}
          held={held}
          onClosed={closed}
        />
      ) : null,
  }
}
