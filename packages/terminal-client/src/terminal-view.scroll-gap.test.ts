// @vitest-environment happy-dom
//
// A terminal reset (RIS, which every host picture starts with) leaves xterm without a row
// height until the next frame. A scroll event in that gap divided by it and stored NaN as the
// scroll position, and every later draw threw (POD-235).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { TerminalView } from './terminal-view'

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) {
    ;(globalThis as Record<string, unknown>).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

interface XtermViewport {
  _currentRowHeight: number
  _ignoreNextScrollEvent: boolean
}

const views: TerminalView[] = []
afterEach(() => {
  for (const view of views.splice(0)) view.dispose()
  vi.unstubAllGlobals()
})

function mounted() {
  const view = new TerminalView({ renderer: 'dom' })
  views.push(view)
  const host = document.createElement('div')
  document.body.appendChild(host)
  view.mount(host)
  const element = host.querySelector('.xterm-viewport') as HTMLElement
  // happy-dom has no layout; xterm ignores scrolls on an element with no offsetParent.
  Object.defineProperty(element, 'offsetParent', { value: host })
  const term = (
    view as unknown as {
      term: {
        buffer: { active: { viewportY: number; baseY: number } }
        _core: { viewport: XtermViewport }
      }
    }
  ).term
  const write = (data: string) => new Promise<void>((done) => view.write(data, done))
  const scrollTo = (top: number) => {
    element.scrollTop = top
    element.dispatchEvent(new Event('scroll'))
  }
  return { write, scrollTo, viewport: term._core.viewport, buffer: () => term.buffer.active }
}

const history = Array.from({ length: 100 }, (_, i) => `line ${i}\r\n`).join('')

describe('a scroll event while xterm has no row height', () => {
  it('leaves the position alone after a picture resets the terminal', async () => {
    // Hold frames, so the gap stays open for the event.
    vi.stubGlobal('requestAnimationFrame', () => 0)
    const { write, scrollTo, viewport, buffer } = mounted()
    await write(`\x1bc${history}`)
    expect(viewport._currentRowHeight).toBe(0)
    const { viewportY } = buffer()
    expect(viewportY).toBeGreaterThan(0)

    scrollTo(0)
    expect(buffer().viewportY).toBe(viewportY)
  })

  it('still lets xterm use up its own ignore flag', () => {
    const { scrollTo, viewport } = mounted()
    viewport._currentRowHeight = 0
    viewport._ignoreNextScrollEvent = true
    scrollTo(0)
    expect(viewport._ignoreNextScrollEvent).toBe(false)
  })

  it('scrolls normally once the row height is known', async () => {
    const { write, scrollTo, viewport, buffer } = mounted()
    await write(history)
    viewport._currentRowHeight = 10
    viewport._ignoreNextScrollEvent = false
    scrollTo(50)
    expect(buffer().viewportY).toBe(5)
  })
})
