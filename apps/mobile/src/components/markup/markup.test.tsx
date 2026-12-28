/** Drawing from a chat: what opens the editor, and where the result may go. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import type { GestureTouchEvent } from 'react-native-gesture-handler'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PickedFile } from '../../lib/composer-media-types'

const seam = vi.hoisted(() => ({
  gesture: null as null | Record<string, (event: unknown) => void>,
  marked: vi.fn(),
  copied: vi.fn(async () => {}),
  release: vi.fn(),
}))
vi.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children: React.ReactNode }) => children,
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
  GestureStateManager: { activate: vi.fn(), deactivate: vi.fn() },
  useManualGesture: (config: typeof seam.gesture) => {
    seam.gesture = config
    return config
  },
}))
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))
vi.mock('../../client/server-profile-context', () => ({
  useServerProfile: () => ({ profile: { httpOrigin: 'https://podium.example' }, bearer: null }),
}))
vi.mock('../../lib/markup-image', () => ({
  canDrawOnImages: true,
  loadMarkupPicture: async () => ({
    uri: 'blob:picture',
    width: 400,
    height: 300,
    photo: false,
    release: seam.release,
  }),
  markedFile: seam.marked,
  copyMarked: seam.copied,
}))
vi.mock('../ActivityModal', () => ({
  ActivityModal: ({ visible, children }: { visible?: boolean; children: React.ReactNode }) =>
    visible === false ? null : children,
}))
vi.mock('../ZoomableImage', () => ({ ZoomableImage: () => null }))
vi.mock('../../navigation/use-dismiss-on-root-leave', () => ({ useDismissOnRootLeave: () => {} }))

const { AttachmentStrip } = await import('../AttachmentStrip')
const { ImageLightbox } = await import('../ImageLightbox')
const { MarkupProvider } = await import('./MarkupProvider')

const file: PickedFile = {
  name: 'marked-shot.png',
  mimeType: 'image/png',
  dataBase64: 'AAAA',
  previewUri: 'blob:marked',
}
const chip = { id: '1', name: 'shot.png', previewUri: 'blob:shot', state: 'ready' as const }

function Chat({ target = 'chat', attach }: Partial<ComponentProps<typeof MarkupProvider>>) {
  return (
    <MarkupProvider target={target} attach={attach}>
      <AttachmentStrip attachments={[chip]} onRemove={() => {}} />
    </MarkupProvider>
  )
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const touch = (type: 'Down' | 'Move' | 'Up', ...touches: [id: number, x: number, y: number][]) =>
  act(() =>
    seam.gesture?.[`onTouches${type}`]?.({
      handlerTag: 1,
      changedTouches: touches.map(([id, x, y]) => ({ id, x, y })),
    } as unknown as GestureTouchEvent),
  )
/** Ready once the picture is laid out: until then a press lands on nothing. */
async function openEditor(): Promise<void> {
  press('Draw on shot.png')
  const area = await screen.findByTestId('markup-area')
  await waitFor(() => expect(area.querySelector('img')).not.toBeNull())
}
function stroke(): void {
  touch('Down', [1, 100, 100])
  touch('Move', [1, 150, 120])
  touch('Up', [1, 150, 120])
}
const add = () => screen.getByRole('button', { name: 'Add to chat' })

beforeEach(() => {
  // Sizes come from layout, which this DOM does not do.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly seen: (entries: unknown[]) => void) {}
      observe(target: Element) {
        this.seen([{ target, contentRect: { width: 400, height: 300 } }])
      }
      unobserve() {}
      disconnect() {}
    },
  )
  for (const [key, value] of [
    ['offsetWidth', 400],
    ['offsetHeight', 300],
  ] as const) {
    vi.spyOn(HTMLElement.prototype, key, 'get').mockReturnValue(value)
  }
  seam.marked.mockResolvedValue(file)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('adds the drawing to the chat it was opened in', async () => {
  const attach = vi.fn()
  render(<Chat attach={attach} />)
  await openEditor()
  expect(add().getAttribute('aria-disabled')).toBe('true')
  stroke()
  await act(async () => fireEvent.click(add()))
  expect(seam.marked.mock.calls[0]?.[1]).toMatchObject([
    {
      tool: 'pen',
      points: [
        { x: 100, y: 100 },
        { x: 150, y: 120 },
      ],
      size: 4,
    },
  ])
  expect(attach).toHaveBeenCalledWith([file])
  expect(screen.queryByTestId('image-markup')).toBeNull()
  expect(seam.release).toHaveBeenCalled()
  // The original chip is still there.
  expect(screen.getByRole('button', { name: 'Remove shot.png' })).toBeTruthy()
})

it('never hands a drawing to another chat, and keeps it to copy instead', async () => {
  const first = vi.fn()
  const second = vi.fn()
  const view = render(<Chat target="one" attach={first} />)
  await openEditor()
  stroke()
  view.rerender(<Chat target="two" attach={second} />)
  await act(async () => fireEvent.click(add()))
  expect(first).not.toHaveBeenCalled()
  expect(second).not.toHaveBeenCalled()
  expect((await screen.findByRole('alert')).textContent).toContain('Your drawing is still here')
  await act(async () => press('Copy image'))
  expect(seam.copied).toHaveBeenCalledOnce()
})

it('asks before it discards a drawing, and not when there is none', async () => {
  render(<Chat attach={vi.fn()} />)
  await openEditor()
  press('Close drawing')
  expect(screen.queryByTestId('image-markup')).toBeNull()
  await openEditor()
  stroke()
  press('Close drawing')
  press('Keep drawing')
  expect(add().getAttribute('aria-disabled')).not.toBe('true')
  press('Close drawing')
  press('Discard')
  expect(screen.queryByTestId('image-markup')).toBeNull()
})

it('drops the stroke a second finger interrupts', async () => {
  render(<Chat attach={vi.fn()} />)
  await openEditor()
  touch('Down', [1, 100, 100])
  touch('Down', [2, 200, 100])
  touch('Move', [1, 90, 100], [2, 260, 100])
  touch('Up', [2, 260, 100])
  touch('Move', [1, 50, 50])
  touch('Up', [1, 50, 50])
  expect(add().getAttribute('aria-disabled')).toBe('true')
})

it('places typed text, and undo takes back the last mark', async () => {
  render(<Chat attach={vi.fn()} />)
  await openEditor()
  press('Text')
  touch('Down', [1, 40, 60])
  touch('Up', [1, 40, 60])
  fireEvent.change(screen.getByLabelText('Text on the image'), { target: { value: ' Wrong ' } })
  press('Done')
  press('Draw')
  stroke()
  press('Undo')
  await act(async () => fireEvent.click(add()))
  expect(seam.marked.mock.calls[0]?.[1]).toEqual([
    { tool: 'text', at: { x: 40, y: 60 }, text: 'Wrong', size: 20, color: '#e5303f' },
  ])
})

it('says so when the image cannot be saved, and keeps the drawing', async () => {
  seam.marked.mockRejectedValue(new Error('no'))
  const attach = vi.fn()
  render(<Chat attach={attach} />)
  await openEditor()
  stroke()
  await act(async () => fireEvent.click(add()))
  expect((await screen.findByRole('alert')).textContent).toBe('The drawing could not be attached.')
  expect(attach).not.toHaveBeenCalled()
  expect(add().getAttribute('aria-disabled')).not.toBe('true')
})

it('offers drawing on an opened image only where a prompt can take it', async () => {
  const onClose = vi.fn()
  const box = <ImageLightbox visible source={{ uri: 'blob:x' }} label="x.png" onClose={onClose} />
  const view = render(box)
  expect(screen.queryByRole('button', { name: 'Draw on image' })).toBeNull()
  view.rerender(
    <MarkupProvider target="chat" attach={undefined}>
      {box}
    </MarkupProvider>,
  )
  expect(screen.queryByRole('button', { name: 'Draw on image' })).toBeNull()
  view.rerender(
    <MarkupProvider target="chat" attach={vi.fn()}>
      {box}
    </MarkupProvider>,
  )
  press('Draw on image')
  expect(onClose).toHaveBeenCalledOnce()
  expect(await screen.findByTestId('image-markup')).toBeTruthy()
})
