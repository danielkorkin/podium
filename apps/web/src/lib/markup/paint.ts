import {
  canvasScale,
  type Mark,
  type MarkShape,
  markedName,
  markShapes,
} from '@podium/client-core/markup'
import { MAX_ATTACHMENT_BYTES } from '@/lib/attachment-limit'

/**
 * DRAWING ON AN IMAGE: painting the shared shapes on a canvas (POD-10, POD-92).
 *
 * What a mark looks like is decided in `@podium/client-core/markup`. The live
 * canvas over the picture and the flattened file are painted by the same
 * function here and cannot disagree.
 */

export const MARK_FONT = '"Geist Variable", system-ui, sans-serif'

/** The web sets letters this much of their size higher than the shared baseline,
 *  so its pictures stay as they were before the shapes were shared. */
const TEXT_LIFT = 0.077

type Painted = { shape: MarkShape; path: Path2D | null }

/** A mark never changes once made, and every one is painted again on each move of the pointer. */
const painted = new WeakMap<Mark, Painted[]>()

function shapesOf(mark: Mark): Painted[] {
  let shapes = painted.get(mark)
  if (!shapes) {
    shapes = markShapes(mark).map((shape) => ({
      shape,
      path: shape.kind === 'text' ? null : new Path2D(shape.path),
    }))
    painted.set(mark, shapes)
  }
  return shapes
}

export function paintMark(ctx: CanvasRenderingContext2D, mark: Mark): void {
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const { shape, path } of shapesOf(mark)) {
    ctx.fillStyle = shape.color
    if (shape.kind === 'text') {
      const y = shape.baseline - shape.size * TEXT_LIFT
      ctx.font = `600 ${shape.size}px ${MARK_FONT}`
      ctx.strokeStyle = shape.outline
      ctx.lineWidth = shape.outlineWidth
      ctx.strokeText(shape.text, shape.x, y)
      ctx.fillText(shape.text, shape.x, y)
    } else if (path && shape.kind === 'fill') ctx.fill(path)
    else if (path) {
      ctx.strokeStyle = shape.color
      ctx.lineWidth = shape.width
      ctx.stroke(path)
    }
  }
  ctx.restore()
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
