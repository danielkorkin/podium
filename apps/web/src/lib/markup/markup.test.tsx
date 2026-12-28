import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MediaLightbox } from '@/components/MediaLightbox'
import { AttachmentStrip } from '@/features/chat/AttachmentStrip'
import { type ComposerSink, registerQuoteSink, resolveImageSink } from '@/lib/quote/quote-sinks'
import { webWorkspace } from '@/lib/workspace-request'
import { ImageMarkup } from './ImageMarkup'
import { loadImage } from './load-image'
import { canvasScale, flattenToFile, isStray, type LoadedImage, markedName } from './marks'
import { closeMarkup, markupRequest, openMarkup } from './markup-request'

const source = {
  image: new Image(),
  url: 'blob:shot',
  photo: false,
  width: 100,
  height: 50,
} as LoadedImage

/** Canvas is not implemented here: `sizes` decides how large each encoding comes out. */
function stubCanvas(sizes: (type: string, width: number) => number): void {
  const ctx = new Proxy({}, { get: () => () => {}, set: () => true })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    done,
    type = 'image/png',
  ) {
    done(new Blob([new Uint8Array(sizes(type, this.width))], { type }))
  })
}

/** A canvas laid out at the picture's own size, so screen and image pixels agree. */
function layOut(): void {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1000)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 100,
    height: 50,
  } as DOMRect)
}

const releases: (() => void)[] = []
function chat(attach?: (files: File[]) => void, onScreen = true, top = 0) {
  const scope = document.createElement('div')
  const composer = document.createElement('textarea')
  scope.append(composer)
  document.body.append(scope)
  composer.getClientRects = () => (onScreen ? [{}] : []) as unknown as DOMRectList
  composer.getBoundingClientRect = () => ({ top, bottom: top + 40, left: 0, right: 300 }) as DOMRect
  const sink: ComposerSink = {
    scope,
    composer,
    name: () => 'Fix login',
    ...(attach ? { attach } : {}),
  }
  const release = registerQuoteSink(sink)
  releases.push(release, () => scope.remove())
  return { scope, composer, sink, release }
}

/** A phone page 844 pixels high, and what of it can be seen. */
function keyboard() {
  const visible = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 })
  let height = 844
  vi.stubGlobal('visualViewport', visible)
  vi.spyOn(document.documentElement, 'clientHeight', 'get').mockImplementation(() => height)
  return {
    show: ({ page = 844, ...next }: Partial<typeof visible> & { page?: number }) => {
      height = page
      Object.assign(visible, next)
      act(() => void visible.dispatchEvent(new Event('resize')))
    },
  }
}

/** `new Image()` that loads at once. */
class LoadedAtOnce {
  naturalWidth = 100
  naturalHeight = 50
  onload?: () => void
  set src(_: string) {
    queueMicrotask(() => this.onload?.())
  }
}

beforeEach(() => {
  vi.stubGlobal('Image', LoadedAtOnce)
})
afterEach(() => {
  cleanup()
  act(() => closeMarkup())
  for (const release of releases.splice(0)) release()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('where a drawn-on image goes', () => {
  it('goes back to the chat it was opened in, and never to another one', () => {
    const attach = vi.fn()
    const mine = chat(attach)
    const other = chat(vi.fn())
    expect(resolveImageSink(mine.composer)).toBe(mine.sink)
    expect(resolveImageSink(other.composer)).toBe(other.sink)
    // This chat takes no files while a mail reply is open.
    const replying = chat()
    expect(resolveImageSink(replying.composer)).toBeNull()
  })

  it('counts only composers on screen', () => {
    chat(vi.fn(), false)
    // Laid out, but scrolled or slid out of the window.
    chat(vi.fn(), true, -200)
    expect(resolveImageSink(document.body)).toBeNull()
  })

  it('names the chat only when the image was opened outside it', () => {
    const { scope, composer } = chat(vi.fn())
    act(() => openMarkup({ src: '/a.png', label: 'a.png' }, document.body))
    expect(markupRequest()).toMatchObject({ target: scope, targetName: 'Fix login' })
    act(() => openMarkup({ src: '/a.png', label: 'a.png' }, composer))
    expect(markupRequest()?.targetName).toBeUndefined()
  })
})

describe('the file', () => {
  it('is a PNG named after the original', async () => {
    stubCanvas(() => 10)
    const file = await flattenToFile(source, [], 'screens/login.jpeg', 100)
    expect([file.name, file.type]).toEqual(['marked-login.png', 'image/png'])
    expect(markedName('marked-login.png', 'png')).toBe('marked-login.png')
    expect(markedName('.png', 'png')).toBe('marked-image.png')
  })

  it('becomes a JPEG, then a smaller one, until an upload accepts it', async () => {
    stubCanvas((type, width) => (type === 'image/png' ? 1000 : width * 2))
    const file = await flattenToFile(source, [], 'a.png', 150)
    expect([file.name, file.type, file.size]).toEqual(['marked-a.jpg', 'image/jpeg', 140])
    await expect(flattenToFile(source, [], 'a.png', 1)).rejects.toThrow('too large')
  })

  it('never makes a PNG of a photo', async () => {
    const types: string[] = []
    stubCanvas((type) => {
      types.push(type)
      return 10
    })
    const file = await flattenToFile({ ...source, photo: true }, [], 'IMG_1.HEIC')
    expect([file.name, types]).toEqual(['marked-IMG_1.jpg', ['image/jpeg']])
  })

  it('keeps very large images within what a canvas can hold', () => {
    expect(canvasScale(1440, 900)).toBe(1)
    const scale = canvasScale(1280, 40_000)
    expect(40_000 * scale).toBeLessThanOrEqual(16_384)
    expect(1280 * scale * 40_000 * scale).toBeLessThanOrEqual(4096 * 4096 + 1)
  })

  it('leaves out stray clicks but keeps a dot', () => {
    const style = { color: '#e5303f', size: 4 }
    const at = { x: 5, y: 5 }
    expect(isStray({ tool: 'arrow', from: at, to: { x: 7, y: 5 }, ...style })).toBe(true)
    expect(isStray({ tool: 'arrow', from: at, to: { x: 40, y: 5 }, ...style })).toBe(false)
    expect(isStray({ tool: 'text', at, text: '  ', ...style })).toBe(true)
    expect(isStray({ tool: 'pen', points: [at], ...style })).toBe(false)
  })
})

describe('loading the image', () => {
  const SERVER = 'https://podium.example'
  /** The page of a hosted workspace: requests to the server name it in a header. */
  const hosted = (answer: () => Response) => {
    window.history.replaceState(null, '', '/w/acme')
    const request = vi.fn(async (_url: string, _init?: RequestInit) => answer())
    vi.stubGlobal('fetch', request)
    return { request, observe: vi.spyOn(webWorkspace, 'observe') }
  }
  afterEach(() => window.history.replaceState(null, '', '/'))

  it('sends the sign-in and the workspace to its own server, also from the desktop app', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:copy')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const { request, observe } = hosted(
      () => new Response('bytes', { headers: { 'content-type': 'image/jpeg' } }),
    )
    // The page's origin is not the server's here, as in the desktop app.
    const loaded = await loadImage({ src: `${SERVER}/files/a.png`, label: 'a' }, SERVER)
    const init = request.mock.calls[0]?.[1]
    expect(init?.credentials).toBe('include')
    expect(new Headers(init?.headers).get('podium-workspace')).toBe('acme')
    expect(observe).toHaveBeenCalledOnce()
    expect([loaded.url, loaded.photo]).toEqual(['blob:copy', true])
    loaded.release()
    expect(revoke).toHaveBeenCalledWith('blob:copy')
  })

  it.each([
    'https://elsewhere.example/a.png',
    // Same host, other port; and a name that only starts like the server's.
    'https://podium.example:8443/a.png',
    'https://podium.example.evil.example/a.png',
  ])('sends nothing of ours to %s', async (src) => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:copy')
    const { request, observe } = hosted(() => new Response('bytes'))
    await loadImage({ src, label: 'a' }, SERVER)
    expect(request).toHaveBeenCalledWith(src, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
    expect(observe).not.toHaveBeenCalled()
  })

  it.each([
    401, 403, 404, 410,
  ])("takes another site's %i as a picture that failed, nothing more", async (status) => {
    const show = vi.fn()
    const erase = vi.fn(async () => true)
    const stop = webWorkspace.watch({
      show,
      check: vi.fn(),
      settings: async () => undefined,
      resume: vi.fn(),
      erase,
    })
    // Worded as our own server words a lost workspace.
    hosted(() => Response.json({ error: 'workspace_not_found' }, { status }))
    await expect(
      loadImage({ src: 'https://elsewhere.example/a.png', label: 'a' }, SERVER),
    ).rejects.toThrow(String(status))
    expect(show).not.toHaveBeenCalled()
    expect(erase).not.toHaveBeenCalled()
    stop()
  })

  it('uses a page-local image as it is and never frees it', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const { request } = hosted(() => new Response())
    const loaded = await loadImage({ src: 'blob:chip', label: 'IMG_1.HEIC' }, SERVER)
    loaded.release()
    expect(loaded.url).toBe('blob:chip')
    expect(loaded.photo).toBe(true)
    expect(request).not.toHaveBeenCalled()
    expect(revoke).not.toHaveBeenCalled()
  })
})

describe('the editor', () => {
  const show = async (target: HTMLElement | null, onClose = vi.fn()) => {
    layOut()
    stubCanvas(() => 10)
    render(
      <ImageMarkup
        request={{ id: 1, src: 'blob:shot', label: 'shot.png', target }}
        httpOrigin="https://podium.example"
        onClose={onClose}
      />,
    )
    const area = await screen.findByLabelText('Drawing area')
    const pointer = { pointerId: 1, pointerType: 'mouse', button: 0 }
    fireEvent.pointerDown(area, { ...pointer, clientX: 5, clientY: 5 })
    fireEvent.pointerMove(area, { ...pointer, clientX: 60, clientY: 30 })
    fireEvent.pointerUp(area, { ...pointer, clientX: 60, clientY: 30 })
    return onClose
  }

  it('attaches the result to its chat and closes', async () => {
    const attach = vi.fn()
    const onClose = await show(chat(attach).scope)
    fireEvent.click(screen.getByRole('button', { name: 'Add to chat' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(attach.mock.calls[0]?.[0][0].name).toBe('marked-shot.png')
  })

  it('keeps the drawing when its chat has gone, and does not pick another', async () => {
    const mine = chat(vi.fn())
    const elsewhere = vi.fn()
    chat(elsewhere)
    const onClose = await show(mine.scope)
    mine.release()
    fireEvent.click(screen.getByRole('button', { name: 'Add to chat' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Your drawing is still here')
    expect(elsewhere).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Add to chat' })).toBeNull()
  })

  it('offers a download where the page cannot copy images', async () => {
    vi.stubGlobal('ClipboardItem', undefined)
    await show(null)
    expect(screen.getByRole('button', { name: 'Download image' })).toBeTruthy()
  })

  it('says a refused copy failed, and offers a download instead', async () => {
    vi.stubGlobal('ClipboardItem', class {})
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { write: () => Promise.reject(new Error('refused')) },
    })
    const success = vi.spyOn(toast, 'success')
    const onClose = await show(null)
    fireEvent.click(screen.getByRole('button', { name: 'Copy image' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Download the image instead')
    expect(screen.getByRole('button', { name: 'Download image' })).toBeTruthy()
    expect(success).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('fits above an iPhone keyboard at the same picture size, and goes back after', async () => {
    const phone = keyboard()
    await show(null)
    fireEvent.click(screen.getByRole('button', { name: 'Text' }))
    fireEvent.click(screen.getByLabelText('Drawing area'), { clientX: 10, clientY: 40 })
    const editor = screen.getByTestId('image-markup')
    const picture = screen.getByLabelText('Drawing area').parentElement as HTMLElement
    const stage = picture.parentElement as HTMLElement
    const size = picture.style.cssText
    expect(editor.style.height).toBe('')

    // Less room than the picture is high, and the text is low in it.
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(20)
    screen.getByLabelText('Text on the image').getBoundingClientRect = () =>
      ({ top: 300, height: 20 }) as DOMRect
    phone.show({ height: 377, offsetTop: 90 })
    expect([editor.style.top, editor.style.height]).toEqual(['90px', '377px'])
    expect(picture.style.cssText).toBe(size)
    expect(stage.scrollTop).toBe(285)
    // Safari moves the page under the keyboard: the editor follows.
    phone.show({ height: 377, offsetTop: 40 })
    expect(editor.style.top).toBe('40px')

    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1000)
    phone.show({ height: 844, offsetTop: 0 })
    expect([editor.style.top, editor.style.height]).toEqual(['', ''])
    expect(picture.style.cssText).toBe(size)
    expect(stage.scrollTop).toBe(0)
  })

  it.each([
    ['Android, where the page itself shrinks', { height: 400, page: 400 }],
    ['a page magnified by pinching', { height: 422, scale: 2 }],
    ['a scrollbar', { height: 829 }],
    ['a phone on its side, with no room left', { height: 16, page: 292 }],
  ])('keeps its own size for %s', async (_, view) => {
    const phone = keyboard()
    await show(null)
    phone.show(view)
    const editor = screen.getByTestId('image-markup')
    expect([editor.style.top, editor.style.height]).toEqual(['', ''])
    expect(editor.hasAttribute('data-keyboard')).toBe(false)
  })

  it('asks before Escape loses a drawing, and not once it is undone', async () => {
    const onClose = await show(null)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByText('Discard this drawing?')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Keep drawing' }))
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledOnce()
  })
})

describe('opening it', () => {
  it('waits for the image itself, then hands it over and closes the viewer', () => {
    const { scope } = chat(vi.fn())
    const onClose = vi.fn()
    const viewer = (standIn: boolean) => (
      <MediaLightbox
        items={[{ kind: 'image', src: '/a.png', label: 'a.png', standIn }]}
        index={0}
        onClose={onClose}
      />
    )
    const { rerender } = render(viewer(true), {
      container: scope.appendChild(document.createElement('div')),
    })
    fireEvent.load(screen.getByRole('img', { name: 'a.png' }))
    const draw = () => screen.getByRole('button', { name: 'Draw on image' }) as HTMLButtonElement
    expect(draw().disabled).toBe(true)
    rerender(viewer(false))
    fireEvent.click(draw())
    expect(markupRequest()).toMatchObject({ src: '/a.png', label: 'a.png', target: scope })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('is offered on image chips only', () => {
    render(
      <AttachmentStrip
        attachments={[
          { id: '1', name: 'shot.png', previewUri: 'blob:shot', state: 'ready' },
          { id: '2', name: 'notes.pdf', previewUri: '', state: 'ready' },
        ]}
        onRemove={() => {}}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Draw on notes.pdf' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Draw on shot.png' }))
    expect(markupRequest()).toMatchObject({ src: 'blob:shot', target: null })
  })
})
