import { Platform } from 'react-native'

/**
 * `onFocus` for a field that opens already filled. Safari puts the caret before
 * the text, so typing landed in front of it; native puts it at the end.
 */
export const caretToEnd =
  Platform.OS === 'web'
    ? (event: { target: unknown }) => {
        const field = event.target
        if (!(field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement)) return
        field.setSelectionRange(field.value.length, field.value.length)
      }
    : undefined
