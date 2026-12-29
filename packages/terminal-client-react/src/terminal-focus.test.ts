// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createTerminalFocus, type TerminalFocus } from './terminal-focus'

let focus: TerminalFocus
let terminal: HTMLElement
const take = vi.fn()

const add = (html: string): HTMLElement => {
  const box = document.createElement('div')
  box.innerHTML = html
  document.body.append(box)
  return box
}
const settle = () => new Promise((done) => setTimeout(done, 200))

beforeEach(() => {
  take.mockReset()
  document.body.innerHTML = ''
  terminal = add('<textarea></textarea>')
  focus = createTerminalFocus(document)
})
afterEach(() => focus.dispose())

it('takes the keyboard at once when nothing holds it', () => {
  focus.request(terminal, take)
  expect(take).toHaveBeenCalledTimes(1)
})

it.each([
  ['a menu', '<div role="menu"></div>'],
  ['a modal dialog', '<div role="dialog" aria-modal="true"></div>'],
])('waits for %s to close', async (_name, html) => {
  const layer = add(html)
  focus.request(terminal, take)
  await settle()
  expect(take).not.toHaveBeenCalled()
  layer.remove()
  await settle()
  expect(take).toHaveBeenCalledTimes(1)
})

it('waits for a non-modal dialog only while the focus is inside it', async () => {
  const card = add('<div role="dialog"><button>Later</button></div>')
  focus.request(terminal, take)
  expect(take).toHaveBeenCalledTimes(1)
  card.querySelector('button')?.focus()
  focus.request(terminal, take)
  await settle()
  expect(take).toHaveBeenCalledTimes(1)
  card.querySelector('button')?.blur()
  await settle()
  expect(take).toHaveBeenCalledTimes(2)
})

it('waits for a menu that opens in the frame after the press', async () => {
  const button = add('<button>New panel</button>')
  let menu: HTMLElement | undefined
  button.addEventListener('mousedown', () =>
    requestAnimationFrame(() => {
      menu = add('<div role="menu"></div>')
    }),
  )
  button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  focus.request(terminal, take)
  await settle()
  expect(menu).toBeDefined()
  expect(take).not.toHaveBeenCalled()
  menu?.remove()
  await settle()
  expect(take).toHaveBeenCalledTimes(1)
})

it('takes the keyboard after a press that opened nothing', async () => {
  document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  focus.request(terminal, take)
  expect(take).not.toHaveBeenCalled()
  await settle()
  expect(take).toHaveBeenCalledTimes(1)
})

it('leaves the focus in a field that got it when the menu closed', async () => {
  const menu = add('<div role="menu"></div>')
  focus.request(terminal, take)
  add('<input>').querySelector('input')?.focus()
  menu.remove()
  await settle()
  expect(take).not.toHaveBeenCalled()
})

it('does not wait for the dialog the terminal is in', () => {
  add('<div role="dialog" aria-modal="true"></div>').firstElementChild?.append(terminal)
  focus.request(terminal, take)
  expect(take).toHaveBeenCalledTimes(1)
})

it('takes nothing after a cancel', async () => {
  const menu = add('<div role="menu"></div>')
  focus.request(terminal, take)()
  menu.remove()
  await settle()
  expect(take).not.toHaveBeenCalled()
})
