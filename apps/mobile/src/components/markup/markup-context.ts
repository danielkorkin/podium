import { createContext, useContext } from 'react'
import type { MarkupSource } from '../../lib/markup-image-types'

export type OpenMarkup = (image: MarkupSource) => void

/** Null where a drawing has no prompt to go to: outside a chat, while the chat
 *  takes no files, inside another modal, or on a platform that cannot draw. */
export const MarkupContext = createContext<OpenMarkup | null>(null)

export function useOpenMarkup(): OpenMarkup | null {
  return useContext(MarkupContext)
}
