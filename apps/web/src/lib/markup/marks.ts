import { MAX_ATTACHMENT_BYTES } from '@/lib/attachment-limit'

/**
 * DRAWING ON AN IMAGE: the marks and how they are painted (POD-10).
 *
 * Every coordinate and width is in the image's own pixels, so the live canvas
 * over the picture and the flattened file are painted by the same function and
 * cannot disagree.
 */

export interface Point {
  x: number
  y: number
}

export type ShapeTool = 'rect' | 'ellipse' | 'arrow'
export type MarkTool = 'pen' | ShapeTool | 'text'

interface MarkStyle {
  color: string
  /** Line width, or the letter height of a text mark. */
  size: number
}

export type Mark = MarkStyle &
  (
    | { tool: 'pen'; points: readonly Point[] }
    | { tool: ShapeTool; from: Point; to: Point }
    | { tool: 'text'; at: Point; text: string }
  )

export const MARK_COLORS = [
  { name: 'Red', value: '#e5303f' },
  { name: 'Yellow', value: '#f5c518' },
  { name: 'Blue', value: '#2a62f0' },
  { name: 'Black', value: '#16171a' },
] as const

export const MARK_FONT = '"Geist Variable", system-ui, sans-serif'

/** Letters get an outline so they read over any picture. */
export function textOutline(color: string): string {
  return color === '#f5c518' ? '#16171a' : '#ffffff'
}

function paintPen(ctx: CanvasRenderingContext2D, points: readonly Point[], size: number): void {
  const [first, ...rest] = points
  if (!first) return
  if (rest.length === 0) {
    ctx.beginPath()
    ctx.arc(first.x, first.y, size / 2, 0, Math.PI * 2)
    ctx.fill()
    return
  }
  ctx.beginPath()
  ctx.moveTo(first.x, first.y)
  // Curves through the midpoints: a fast stroke has few points and would show corners.
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i] as Point
    const b = points[i + 1] as Point
    ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2)
  }
  const last = points[points.length - 1] as Point
  ctx.lineTo(last.x, last.y)
  ctx.stroke()
}

function paintArrow(ctx: CanvasRenderingContext2D, from: Point, to: Point, size: number): void {
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  if (length === 0) return
  const head = Math.min(size * 4.5, length * 0.6)
  const angle = Math.atan2(to.y - from.y, to.x - from.x)
  const along = (distance: number, side: number): Point => ({
    x: to.x - Math.cos(angle) * distance - Math.sin(angle) * side,
    y: to.y - Math.sin(angle) * distance + Math.cos(angle) * side,
  })
  // The shaft ends inside the head, so its round cap never blunts the tip.
  const neck = along(head * 0.8, 0)
  ctx.beginPath()
  ctx.moveTo(from.x, from.y)
  ctx.lineTo(neck.x, neck.y)
  ctx.stroke()
  const left = along(head, head * 0.5)
  const right = along(head, -head * 0.5)
  ctx.beginPath()
  ctx.moveTo(to.x, to.y)
  ctx.lineTo(left.x, left.y)
  ctx.lineTo(right.x, right.y)
  ctx.closePath()
  ctx.fill()
}

export function paintMark(ctx: CanvasRenderingContext2D, mark: Mark): void {
  ctx.save()
  ctx.strokeStyle = mark.color
  ctx.fillStyle = mark.color
  ctx.lineWidth = mark.size
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (mark.tool === 'pen') paintPen(ctx, mark.points, mark.size)
  else if (mark.tool === 'arrow') paintArrow(ctx, mark.from, mark.to, mark.size)
  else if (mark.tool === 'text') {
    ctx.font = `600 ${mark.size}px ${MARK_FONT}`
    ctx.textBaseline = 'middle'
    ctx.strokeStyle = textOutline(mark.color)
    ctx.lineWidth = mark.size / 5
    ctx.strokeText(mark.text, mark.at.x, mark.at.y)
    ctx.fillText(mark.text, mark.at.x, mark.at.y)
  } else {
    const x = Math.min(mark.from.x, mark.to.x)
    const y = Math.min(mark.from.y, mark.to.y)
    const width = Math.abs(mark.to.x - mark.from.x)
    const height = Math.abs(mark.to.y - mark.from.y)
    ctx.beginPath()
    if (mark.tool === 'rect') ctx.rect(x, y, width, height)
    else ctx.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.restore()
}

/** A shape smaller than its own line is a stray click, not a mark. */
export function isStray(mark: Mark): boolean {
  if (mark.tool === 'pen') return mark.points.length === 0
  if (mark.tool === 'text') return mark.text.trim() === ''
  return Math.hypot(mark.to.x - mark.from.x, mark.to.y - mark.from.y) < mark.size * 1.5
}

/** iOS Safari draws nothing on a canvas larger than this. */
const MAX_CANVAS_AREA = 4096 * 4096
const MAX_CANVAS_SIDE = 16_384

/** How much of its own size an image may keep on one canvas. */
export function canvasScale(width: number, height: number): number {
  return Math.min(
    1,
    Math.sqrt(MAX_CANVAS_AREA / (width * height)),
    MAX_CANVAS_SIDE / Math.max(width, height),
  )
}

/** `screens/login.png` becomes `marked-login.png`. In front, because a chip cuts off the end
 *  of a long name. Drawing on it again keeps that name. */
export function markedName(label: string, extension: 'png' | 'jpg'): string {
  const name = label.split(/[\\/]/).pop() ?? ''
  const stem = name
    .replace(/\.(png|jpe?g|gif|webp|avif|bmp|svg|ico|hei[cf])$/i, '')
    .replace(/^marked-/, '')
  return `marked-${stem.trim() || 'image'}.${extension}`
}

export interface LoadedImage {
  image: HTMLImageElement
  /** The object URL the picture and the canvas both read. */
  url: string
  /** A photo: already JPEG, and slow and huge as a PNG. */
  photo: boolean
  width: number
  height: number
}

function paintAll(source: LoadedImage, marks: readonly Mark[], scale: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(source.width * scale))
  canvas.height = Math.max(1, Math.round(source.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No canvas')
  ctx.drawImage(source.image, 0, 0, canvas.width, canvas.height)
  ctx.scale(canvas.width / source.width, canvas.height / source.height)
  for (const mark of marks) paintMark(ctx, mark)
  return canvas
}

function encode(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The image could not be saved'))),
      type,
      quality,
    ),
  )
}

/** The picture and its marks as one PNG. */
export async function flattenToPng(source: LoadedImage, marks: readonly Mark[]): Promise<Blob> {
  return encode(paintAll(source, marks, canvasScale(source.width, source.height)), 'image/png')
}

/** The picture and its marks as one file an upload accepts. A screenshot stays a
 *  PNG; a photo, or a PNG that is too large, becomes a JPEG, at a smaller size if
 *  even that is. */
export async function flattenToFile(
  source: LoadedImage,
  marks: readonly Mark[],
  label: string,
  limit = MAX_ATTACHMENT_BYTES,
): Promise<File> {
  if (!source.photo) {
    const png = await flattenToPng(source, marks)
    if (png.size <= limit) return new File([png], markedName(label, 'png'), { type: 'image/png' })
  }
  let scale = canvasScale(source.width, source.height)
  for (let attempt = 0; attempt < 6; attempt++) {
    const canvas = paintAll(source, marks, scale)
    const ctx = canvas.getContext('2d')
    if (ctx) {
      // JPEG has no transparency; without this, clear areas turn black.
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.globalCompositeOperation = 'destination-over'
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    const jpeg = await encode(canvas, 'image/jpeg', 0.9)
    if (jpeg.size <= limit) {
      return new File([jpeg], markedName(label, 'jpg'), { type: 'image/jpeg' })
    }
    scale *= 0.7
  }
  throw new Error('The image is too large to attach')
}
