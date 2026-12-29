import { Dialog } from '@base-ui/react/dialog'
import {
  canvasScale,
  isStray,
  MARK_COLORS,
  type Mark,
  type MarkTool,
  markedName,
  type Point,
  textOutline,
} from '@podium/client-core/markup'
import {
  ArrowUpRight,
  Circle,
  Maximize,
  Pencil,
  Square,
  Type,
  Undo2,
  X,
  ZoomIn,
} from 'lucide-react'
import {
  type JSX,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { imageSinkOf } from '@/lib/quote/quote-sinks'
import { loadImage } from './load-image'
import type { MarkupRequest } from './markup-request'
import { flattenToFile, flattenToPng, type LoadedImage, MARK_FONT, paintMark } from './paint'
import { useKeyboardSpace } from './use-keyboard-space'
import './image-markup.css'

const TOOLS: { tool: MarkTool; label: string; Icon: typeof Pencil }[] = [
  { tool: 'pen', label: 'Draw', Icon: Pencil },
  { tool: 'arrow', label: 'Arrow', Icon: ArrowUpRight },
  { tool: 'rect', label: 'Rectangle', Icon: Square },
  { tool: 'ellipse', label: 'Ellipse', Icon: Circle },
  { tool: 'text', label: 'Text', Icon: Type },
]

/** Sizes on screen, in CSS pixels; a mark keeps the look it was drawn with. */
const LINE = 4
const LETTERS = 20

const canCopyImage = (): boolean =>
  typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function'

function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** The box the picture is fitted into. Its height is kept while a keyboard covers part of it. */
function useBoxSize(
  element: HTMLElement | null,
  keepHeight: boolean,
): { width: number; height: number } | null {
  const [box, setBox] = useState<{ width: number; height: number } | null>(null)
  useLayoutEffect(() => {
    if (!element) return
    const measure = (): void => {
      const width = element.clientWidth
      setBox((now) => {
        const height = keepHeight && now ? now.height : element.clientHeight
        return now?.width === width && now.height === height ? now : { width, height }
      })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element, keepHeight])
  return box
}

/**
 * DRAW ON AN IMAGE AND SEND IT TO THE AGENT (POD-10).
 *
 * The picture is an `<img>` with a canvas of marks over it. The original is never
 * changed: finishing paints both onto a new file and attaches that to the chat.
 */
export function ImageMarkup({
  request,
  httpOrigin,
  onClose,
}: {
  request: MarkupRequest
  httpOrigin: string
  onClose: () => void
}): JSX.Element {
  const [source, setSource] = useState<LoadedImage | null>(null)
  const [failed, setFailed] = useState(false)
  const [tool, setTool] = useState<MarkTool>('pen')
  const [color, setColor] = useState<string>(MARK_COLORS[0].value)
  const [marks, setMarks] = useState<readonly Mark[]>([])
  const [typing, setTyping] = useState<{ at: Point; text: string } | null>(null)
  const [zoomed, setZoomed] = useState(false)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toChat, setToChat] = useState(request.target !== null)
  const [toClipboard, setToClipboard] = useState(canCopyImage)
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const doneRef = useRef<HTMLButtonElement>(null)
  const textRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let alive = true
    let release: (() => void) | undefined
    loadImage({ src: request.src, label: request.label }, httpOrigin).then(
      (loaded) => {
        if (!alive) {
          loaded.release()
          return
        }
        release = loaded.release
        setSource(loaded)
      },
      () => {
        if (alive) setFailed(true)
      },
    )
    return () => {
      alive = false
      release?.()
    }
  }, [request.src, request.label, httpOrigin])

  const keyboard = useKeyboardSpace()
  const keyboardOpen = keyboard !== null
  const box = useBoxSize(stage, keyboardOpen)
  const fit = source && box ? Math.min(1, box.width / source.width, box.height / source.height) : 1
  const scale = fit * (zoomed ? 2 : 1)
  const width = source ? Math.max(1, source.width * scale) : 0
  const height = source ? Math.max(1, source.height * scale) : 0

  // The picture keeps its size above a keyboard, so text stays readable and marks stay
  // put; it scrolls to the text instead, and back when the keyboard closes.
  useLayoutEffect(() => {
    if (!keyboardOpen || !stage) return
    const { scrollTop, scrollLeft } = stage
    return () => {
      stage.scrollTop = scrollTop
      stage.scrollLeft = scrollLeft
    }
  }, [keyboardOpen, stage])
  const keyboardHeight = keyboard?.height
  useLayoutEffect(() => {
    if (keyboardHeight === undefined || !stage || !textRef.current) return
    const text = textRef.current.getBoundingClientRect()
    const view = stage.getBoundingClientRect()
    stage.scrollTop += text.top + text.height / 2 - (view.top + view.height / 2)
  }, [keyboardHeight, stage])

  // The stroke under the pointer lives outside React: it changes per move.
  const drawing = useRef<Mark | null>(null)
  const frame = useRef(0)
  const paint = useCallback(() => {
    frame.current = 0
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || !source) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.scale(canvas.width / source.width, canvas.height / source.height)
    for (const mark of marks) paintMark(ctx, mark)
    if (drawing.current) paintMark(ctx, drawing.current)
  }, [marks, source])
  const latestPaint = useRef(paint)
  latestPaint.current = paint
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || width === 0) return
    const ratio = window.devicePixelRatio || 1
    const dense = ratio * canvasScale(width * ratio, height * ratio)
    const w = Math.max(1, Math.round(width * dense))
    const h = Math.max(1, Math.round(height * dense))
    // Setting a size clears the canvas, so only on a change.
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    paint()
  }, [paint, width, height])
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  const repaint = (): void => {
    if (!frame.current) frame.current = requestAnimationFrame(() => latestPaint.current())
  }

  const place = (event: { clientX: number; clientY: number }): Point => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect || !source || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 }
    const along = (at: number, size: number): number => Math.min(size, Math.max(0, at * size))
    return {
      x: along((event.clientX - rect.left) / rect.width, source.width),
      y: along((event.clientY - rect.top) / rect.height, source.height),
    }
  }

  // One pointer draws. Two fingers move a zoomed picture, and so does one finger
  // once a pen has been used: a resting palm must not leave marks.
  const active = useRef<number | null>(null)
  const fingers = useRef(new Map<number, Point>())
  const panning = useRef(false)
  const penUsed = useRef(false)
  const dropStroke = (): void => {
    active.current = null
    if (!drawing.current) return
    drawing.current = null
    repaint()
  }
  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (busy || asking) return
    if (event.pointerType === 'pen') penUsed.current = true
    if (event.pointerType === 'touch') {
      fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (fingers.current.size > 1 || (penUsed.current && tool !== 'text')) {
        if (active.current !== null && fingers.current.has(active.current)) dropStroke()
        panning.current = active.current === null
        return
      }
    } else if (event.button !== 0) return
    if (tool === 'text') return
    if (active.current !== null) {
      // The palm landed before the pen: the pen takes over.
      if (event.pointerType !== 'pen' || !fingers.current.has(active.current)) return
      dropStroke()
    }
    active.current = event.pointerId
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const at = place(event)
    const style = { color, size: LINE / scale }
    drawing.current =
      tool === 'pen' ? { tool, points: [at], ...style } : { tool, from: at, to: at, ...style }
    setError(null)
    repaint()
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const finger = fingers.current.get(event.pointerId)
    if (finger && panning.current) {
      const share = fingers.current.size
      stage?.scrollBy((finger.x - event.clientX) / share, (finger.y - event.clientY) / share)
      fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
      return
    }
    const mark = drawing.current
    if (active.current !== event.pointerId || !mark) return
    if (mark.tool === 'pen') {
      // The browser hands over one event per frame; the ones it merged keep a fast curve round.
      const merged = event.nativeEvent.getCoalescedEvents?.() ?? []
      const added = (merged.length ? merged : [event]).map(place)
      drawing.current = { ...mark, points: [...mark.points, ...added] }
    } else if (mark.tool !== 'text') drawing.current = { ...mark, to: place(event) }
    repaint()
  }
  const onPointerEnd = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    fingers.current.delete(event.pointerId)
    if (fingers.current.size === 0) panning.current = false
    if (active.current !== event.pointerId) return
    const mark = drawing.current
    dropStroke()
    if (event.type === 'pointerup' && mark && !isStray(mark)) setMarks((now) => [...now, mark])
  }

  /** The marks with the text still in its box, so finishing never drops it. */
  const withTyped = (): readonly Mark[] => {
    if (!typing) return marks
    const mark: Mark = {
      tool: 'text',
      at: typing.at,
      text: typing.text.trim(),
      color,
      size: LETTERS / scale,
    }
    return isStray(mark) ? marks : [...marks, mark]
  }
  const keepTyped = (): void => {
    setMarks(withTyped())
    setTyping(null)
  }
  const undo = (): void => {
    if (typing) setTyping(null)
    else setMarks((now) => now.slice(0, -1))
  }
  const dirty = marks.length > 0 || Boolean(typing?.text.trim())
  const leave = (): void => {
    if (busy) return
    if (dirty) setAsking(true)
    else onClose()
  }

  const finish = async (): Promise<void> => {
    if (!source || busy) return
    const all = withTyped()
    setMarks(all)
    setTyping(null)
    setError(null)
    setBusy(true)
    try {
      if (request.receive) {
        request.receive(await flattenToFile(source, all, request.label))
        onClose()
        return
      }
      if (!toChat) {
        if (toClipboard) {
          // The promise goes in unresolved: Safari allows a copy only inside the press.
          await navigator.clipboard.write([
            new ClipboardItem({ 'image/png': flattenToPng(source, all) }),
          ])
          toast.success('Image copied. Paste it into any chat.')
        } else saveBlob(await flattenToPng(source, all), markedName(request.label, 'png'))
        onClose()
        return
      }
      const file = await flattenToFile(source, all, request.label)
      const sink = request.target ? imageSinkOf(request.target) : null
      if (!sink) {
        setToChat(false)
        setError('That chat no longer takes attachments. Your drawing is still here.')
        return
      }
      sink.attach([file])
      onClose()
      // After the dialog hands focus back, or it would take it from the prompt.
      requestAnimationFrame(() => requestAnimationFrame(() => sink.composer.focus()))
    } catch {
      setError(
        toChat
          ? 'The drawing could not be attached.'
          : toClipboard
            ? 'The browser did not allow the copy. Download the image instead.'
            : 'The drawing could not be saved.',
      )
      if (!toChat) setToClipboard(false)
    } finally {
      setBusy(false)
    }
  }

  const keys = useRef({ leave, undo, asking, typing })
  keys.current = { leave, undo, asking, typing }
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const now = keys.current
      if (event.key === 'Escape') {
        // Before WebKit hands Escape to the full-screen window (see MediaLightbox).
        event.preventDefault()
        event.stopPropagation()
        if (now.asking) setAsking(false)
        else if (now.typing) setTyping(null)
        else now.leave()
      } else if (
        event.key.toLowerCase() === 'z' &&
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        !now.typing
      ) {
        event.preventDefault()
        event.stopPropagation()
        now.undo()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  return (
    <Dialog.Root open onOpenChange={(open) => !open && leave()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="image-markup-backdrop" />
        <Dialog.Popup
          className="image-markup"
          initialFocus={doneRef}
          data-testid="image-markup"
          data-keyboard={keyboardOpen || undefined}
          style={keyboard ?? undefined}
        >
          <header className="image-markup-header">
            <div className="image-markup-heading">
              <Dialog.Title className="image-markup-title" title={request.label}>
                {request.label}
              </Dialog.Title>
              <Dialog.Description className="image-markup-description">
                The original image is not changed.
              </Dialog.Description>
            </div>
            <Button
              type="button"
              variant="ghost"
              className="image-markup-tool"
              aria-label="Close drawing"
              title="Close"
              onClick={leave}
            >
              <X size={18} aria-hidden="true" />
            </Button>
          </header>
          <div className="image-markup-stage">
            <div className="image-markup-view" ref={setStage}>
              {failed ? (
                <p role="status" className="image-markup-note">
                  This image couldn’t be opened for drawing.
                </p>
              ) : !source ? (
                <p role="status" className="image-markup-note">
                  Loading image…
                </p>
              ) : (
                <div className="image-markup-picture" style={{ width, height }}>
                  <img src={source.url} alt={request.label} draggable={false} />
                  <canvas
                    ref={canvasRef}
                    data-tool={tool}
                    aria-label="Drawing area"
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerEnd}
                    onPointerCancel={onPointerEnd}
                    onClick={(event) => {
                      if (tool !== 'text' || busy || asking) return
                      // A press beside open text finishes it; the next press starts another.
                      if (typing) keepTyped()
                      else setTyping({ at: place(event), text: '' })
                    }}
                    // The press after a tap would take focus from the text box it opened.
                    onMouseDown={(event) => event.preventDefault()}
                  />
                  {typing && (
                    <input
                      ref={textRef}
                      // biome-ignore lint/a11y/noAutofocus: the press that made this box asked to type in it.
                      autoFocus
                      className="image-markup-text"
                      aria-label="Text on the image"
                      placeholder="Type here"
                      autoComplete="off"
                      enterKeyHint="done"
                      value={typing.text}
                      style={{
                        left: typing.at.x * scale,
                        top: typing.at.y * scale,
                        maxWidth: Math.max(120, width - typing.at.x * scale),
                        color,
                        fontFamily: MARK_FONT,
                        fontSize: LETTERS,
                        WebkitTextStroke: `${LETTERS / 5}px ${textOutline(color)}`,
                      }}
                      onChange={(event) => setTyping({ ...typing, text: event.target.value })}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                        event.preventDefault()
                        keepTyped()
                      }}
                    />
                  )}
                </div>
              )}
            </div>
          </div>
          <footer className="image-markup-footer">
            {error && (
              <p role="alert" className="image-markup-error">
                {error}
              </p>
            )}
            {asking ? (
              <div className="image-markup-bar" role="alertdialog" aria-label="Discard drawing">
                <span className="image-markup-ask">Discard this drawing?</span>
                <Button type="button" variant="outline" size="lg" onClick={() => setAsking(false)}>
                  Keep drawing
                </Button>
                <Button type="button" variant="destructive" size="lg" onClick={onClose}>
                  Discard
                </Button>
              </div>
            ) : (
              <div className="image-markup-bar">
                <div className="image-markup-group" role="toolbar" aria-label="Drawing tools">
                  {TOOLS.map(({ tool: each, label, Icon }) => (
                    <Button
                      key={each}
                      type="button"
                      variant="ghost"
                      className="image-markup-tool"
                      aria-label={label}
                      aria-pressed={tool === each}
                      title={label}
                      onClick={() => {
                        if (typing) keepTyped()
                        setTool(each)
                      }}
                    >
                      <Icon size={17} aria-hidden="true" />
                    </Button>
                  ))}
                </div>
                <fieldset className="image-markup-group" aria-label="Color">
                  {MARK_COLORS.map(({ name, value }) => (
                    <button
                      data-pressable
                      key={value}
                      type="button"
                      className="image-markup-color"
                      aria-label={name}
                      aria-pressed={color === value}
                      title={name}
                      style={{ '--mark-color': value } as React.CSSProperties}
                      // Keep the caret in open text while its color changes.
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => setColor(value)}
                    />
                  ))}
                </fieldset>
                <div className="image-markup-group">
                  <Button
                    type="button"
                    variant="ghost"
                    className="image-markup-tool"
                    aria-label="Undo"
                    title="Undo"
                    disabled={marks.length === 0 && !typing}
                    onClick={undo}
                  >
                    <Undo2 size={17} aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="image-markup-tool"
                    aria-label={zoomed ? 'Fit image' : 'Zoom image'}
                    aria-pressed={zoomed}
                    title={zoomed ? 'Fit' : 'Zoom (move with two fingers or the scroll wheel)'}
                    disabled={!source}
                    onClick={() => {
                      // Open text keeps the size it was typed at.
                      if (typing) keepTyped()
                      setZoomed(!zoomed)
                    }}
                  >
                    {zoomed ? (
                      <Maximize size={17} aria-hidden="true" />
                    ) : (
                      <ZoomIn size={17} aria-hidden="true" />
                    )}
                  </Button>
                </div>
                <Button
                  ref={doneRef}
                  type="button"
                  size="lg"
                  className="image-markup-done"
                  disabled={!source || !dirty}
                  pending={busy}
                  onClick={() => void finish()}
                >
                  {request.receive ? (
                    'Use drawing'
                  ) : !toChat ? (
                    toClipboard ? (
                      'Copy image'
                    ) : (
                      'Download image'
                    )
                  ) : request.targetName ? (
                    <span className="image-markup-target" title={request.targetName}>
                      Add to “{request.targetName}”
                    </span>
                  ) : (
                    'Add to chat'
                  )}
                </Button>
              </div>
            )}
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
