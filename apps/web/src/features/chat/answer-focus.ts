import { createContext, type RefObject, useCallback, useContext } from 'react'

/**
 * WHERE FOCUS GOES ONCE AN ANSWER IS IN (POD-263).
 *
 * Sending locks the pressed button, and the card leaves when the agent moves on,
 * so focus fell to the page and the next key went nowhere. A delivered answer
 * hands focus to the next question if one is waiting, otherwise to the message
 * box. A refused one gives it back to the card. Focus the operator has already
 * put somewhere else is left alone.
 */
export type AnswerFocus = (card: HTMLElement | null, delivered: boolean) => void

export const AnswerFocusContext = createContext<AnswerFocus>(() => {})
export const useAnswerFocus = (): AnswerFocus => useContext(AnswerFocusContext)

const CARDS = '[data-answer-card]'
const enabled = (card: Element, selector: string): HTMLElement | null =>
  card.querySelector<HTMLElement>(`${selector}:not(:disabled)`)

/** A menu takes digits on its options. Any other request takes focus on the card
 *  itself, so a held Enter can never approve something nobody has read. */
function entry(card: HTMLElement): HTMLElement | null {
  if (card.dataset.answerCard === 'menu') return enabled(card, 'button[role]')
  return enabled(card, 'button') ? card : null
}

export function useAnswerFocusTarget(
  surface: RefObject<HTMLElement | null>,
  composer: RefObject<HTMLTextAreaElement | null>,
  isMobile: boolean,
): AnswerFocus {
  return useCallback(
    (card, delivered) => {
      const at = document.activeElement
      if (at && at !== document.body && !card?.contains(at)) return
      if (!delivered) {
        // The card unlocks in the commit that shows the refusal.
        requestAnimationFrame(() => {
          if (card?.isConnected && document.activeElement === document.body)
            entry(card)?.focus({ preventScroll: true })
        })
        return
      }
      const waiting = [...(surface.current?.querySelectorAll<HTMLElement>(CARDS) ?? [])]
      const next = waiting
        .filter((other) => other !== card)
        .map(entry)
        .find(Boolean)
      if (next) next.focus()
      // On a phone the message box would raise the keyboard over the chat.
      else if (!isMobile) composer.current?.focus({ preventScroll: true })
    },
    [surface, composer, isMobile],
  )
}
