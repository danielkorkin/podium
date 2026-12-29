// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FrameGuard, FrameWatch } from './frame-guard'

let guard: FrameGuard
let watch: FrameWatch
let release: () => void
let active: Element | null
const at = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

/** What a browser does when the page in the frame calls `focus()`: no `focusin` out here. */
function pageTakesKeyboard(told = true) {
  active = at('page')
  if (told) window.dispatchEvent(new Event('blur'))
}
function personGoesTo(id: string) {
  at(id).focus()
}

beforeEach(() => {
  vi.useFakeTimers()
  document.body.innerHTML = `<textarea id="chat"></textarea><input id="password" type="password">
    <input id="tick" type="checkbox"><button id="send"></button>
    <div id="remote" role="application" tabindex="0"></div>
    <div id="editor" contenteditable="true" tabindex="0"></div>
    <div><iframe id="page"></iframe></div>`
  active = document.body
  vi.spyOn(document, 'activeElement', 'get').mockImplementation(() =>
    active?.isConnected ? active : document.body,
  )
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  document.addEventListener('focusin', (event) => {
    active = event.target as Element
  })
  guard = new FrameGuard()
  watch = new FrameWatch(guard, () => at<HTMLIFrameElement>('page'))
  release = guard.watch(watch)
})
afterEach(() => {
  release()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('a framed page and the keyboard', () => {
  it('goes the moment it takes the keyboard from a field, which gets it back', () => {
    personGoesTo('chat')
    expect(guard.typing).toBe(true)
    pageTakesKeyboard()
    // At once: a key could follow in the next turn.
    expect(at('page')).toBeNull()
    expect(watch.taken).toBe(true)
    vi.advanceTimersByTime(1)
    expect(document.activeElement).toBe(at('chat'))
    expect(guard.typing).toBe(true)
  })

  it('gives the field the keyboard again before the next key can come', async () => {
    personGoesTo('chat')
    const focus = vi.spyOn(at('chat'), 'focus')
    pageTakesKeyboard()
    expect(focus).toHaveBeenCalledTimes(1)
    // No timer has run: a key could be handled before one.
    await Promise.resolve()
    expect(focus).toHaveBeenCalledTimes(2)
  })

  it('goes too when no event told of it, as in a window in the background', () => {
    personGoesTo('chat')
    pageTakesKeyboard(false)
    vi.advanceTimersByTime(100)
    expect(at('page')).toBeNull()
  })

  it.each(['editor', 'remote', 'password'])('protects the %s', (id) => {
    personGoesTo(id)
    pageTakesKeyboard()
    expect(at('page')).toBeNull()
  })

  it('stays when the person clicked into it, also from a field', () => {
    personGoesTo('chat')
    const focus = vi.spyOn(at('page'), 'focus').mockImplementation(() => pageTakesKeyboard())
    watch.enter()
    expect(focus).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(1_000)
    expect(at('page')).not.toBeNull()
    expect(watch.taken).toBe(false)
  })

  it.each(['send', 'tick'])('may have the keyboard when only the %s had it', (id) => {
    personGoesTo('chat')
    personGoesTo(id)
    pageTakesKeyboard()
    expect(at('page')).not.toBeNull()
  })

  it('comes back when the person asks', () => {
    personGoesTo('chat')
    pageTakesKeyboard()
    vi.advanceTimersByTime(1)
    watch.show()
    expect(watch.taken).toBe(false)
    expect(guard.typing).toBe(false)
  })

  it('leaves the keyboard where the person moved it meanwhile', () => {
    personGoesTo('chat')
    pageTakesKeyboard()
    personGoesTo('send')
    vi.advanceTimersByTime(1)
    expect(document.activeElement).toBe(at('send'))
  })

  it('has no place while a password is typed, and one again when its field closes', () => {
    personGoesTo('password')
    expect(guard.secret).toBe(true)
    at('password').remove()
    vi.advanceTimersByTime(1_000)
    expect(guard.secret).toBe(false)
    expect(guard.typing).toBe(false)
  })

  it('counts a field that had the keyboard before the frame came', () => {
    release()
    personGoesTo('password')
    release = guard.watch(watch)
    expect(guard.secret).toBe(true)
  })

  it('stops listening with the last frame', () => {
    release()
    personGoesTo('chat')
    expect(guard.typing).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
})
