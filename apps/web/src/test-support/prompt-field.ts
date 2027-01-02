import { EditorView } from '@codemirror/view'
import { act, screen } from '@testing-library/react'

/** The New task box's prompt, which is an editor and not a form field: no `value` to read or set. */
export const PROMPT_LABEL = 'What do you want to work on?'

export const promptBox = (): HTMLElement => screen.getByLabelText(PROMPT_LABEL)

export function promptView(): EditorView {
  const view = EditorView.findFromDOM(promptBox())
  if (!view) throw new Error('The prompt has no editor')
  return view
}

/** The prompt's text as the draft holds it, each mention by its link. */
export const promptText = (): string => promptView().state.doc.toString()

/** Make the prompt say `text`, the caret after it, as typing it would. */
export function typePrompt(text: string, caret = text.length): void {
  act(() => {
    const view = promptView()
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: caret },
      userEvent: 'input.type',
    })
  })
}
