import {
  canvasScale,
  type Mark,
  type MarkShape,
  markedName,
  markShapes,
} from '@podium/client-core/markup'
import { fetchAuthenticatedAsset } from '../client/authenticated-assets'
import { fontFaces } from '../theme/font-family'
import { MAX_ATTACHMENT_BYTES } from './composer-media-limits'
import type { PickedFile } from './composer-media-types'
import {
  type MarkupPicture,
  type MarkupServer,
  type MarkupSource,
  onOwnServer,
} from './markup-image-types'

/** Drawing on an image, the browser half: a canvas paints the finished file.
 *  See `./markup-image.ts` for the native half. */
export const canDrawOnImages = true

function readImage(uri: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Image could not be read'))
    image.src = uri
  })
}

export async function loadMarkupPicture(
  { uri: src, label }: MarkupSource,
  server: MarkupServer,
): Promise<MarkupPicture> {
  // The page's own already; its content policy does not let these be fetched.
  const local = /^(blob|data):/i.test(src)
  let uri = src
  let photo = /^data:image\/(jpeg|hei[cf])/i.test(src) || /\.(jpe?g|hei[cf])$/i.test(label)
  if (!local) {
    const response = onOwnServer(src, server.httpOrigin)
      ? await fetchAuthenticatedAsset(src, null)
      : await fetch(src, { credentials: 'omit', referrerPolicy: 'no-referrer' })
    if (!response.ok) throw new Error(`Image answered ${response.status}`)
    // Shown from an object URL: an image from another origin locks the canvas.
    const bytes = await response.blob()
    photo = bytes.type === 'image/jpeg'
    uri = URL.createObjectURL(bytes)
  }
  const release = (): void => {
    if (!local) URL.revokeObjectURL(uri)
  }
  try {
    const { naturalWidth, naturalHeight } = await readImage(uri)
    // An SVG without its own size reports 0 in some browsers.
    const sized = naturalWidth > 0 && naturalHeight > 0
    return {
      uri,
      width: sized ? naturalWidth : 1200,
      height: sized ? naturalHeight : 900,
      photo,
      release,
    }
  } catch (error) {
    release()
    throw error
  }
}

function paint(ctx: CanvasRenderingContext2D, shape: MarkShape): void {
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.fillStyle = shape.color
  if (shape.kind === 'text') {
    ctx.font = `${shape.size}px "${fontFaces.sansSemiBold}", system-ui, sans-serif`
    ctx.strokeStyle = shape.outline
    ctx.lineWidth = shape.outlineWidth
    ctx.strokeText(shape.text, shape.x, shape.baseline)
    ctx.fillText(shape.text, shape.x, shape.baseline)
  } else if (shape.kind === 'fill') ctx.fill(new Path2D(shape.path))
  else {
    ctx.strokeStyle = shape.color
    ctx.lineWidth = shape.width
    ctx.stroke(new Path2D(shape.path))
  }
}

async function encode(
  picture: MarkupPicture,
  marks: readonly Mark[],
  scale: number,
  type: 'image/png' | 'image/jpeg',
): Promise<Blob> {
  const image = await readImage(picture.uri)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(picture.width * scale))
  canvas.height = Math.max(1, Math.round(picture.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No canvas')
  if (type === 'image/jpeg') {
    // JPEG has no transparency; without this, clear areas turn black.
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  ctx.scale(canvas.width / picture.width, canvas.height / picture.height)
  for (const shape of marks.flatMap(markShapes)) paint(ctx, shape)
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The image could not be saved'))),
      type,
      0.9,
    ),
  )
}

async function flatten(picture: MarkupPicture, marks: readonly Mark[]): Promise<Blob> {
  let scale = canvasScale(picture.width, picture.height)
  if (!picture.photo) {
    const png = await encode(picture, marks, scale, 'image/png')
    if (png.size <= MAX_ATTACHMENT_BYTES) return png
  }
  for (let attempt = 0; attempt < 6; attempt++) {
    const jpeg = await encode(picture, marks, scale, 'image/jpeg')
    if (jpeg.size <= MAX_ATTACHMENT_BYTES) return jpeg
    scale *= 0.7
  }
  throw new Error('The image is too large to attach')
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('The image could not be read'))
    reader.readAsDataURL(blob)
  })
}

/** The picture and its marks as one file an upload accepts. A screenshot stays a
 *  PNG; a photo, or a PNG that is too large, becomes a JPEG. */
export async function markedFile(
  picture: MarkupPicture,
  marks: readonly Mark[],
  label: string,
): Promise<PickedFile> {
  const blob = await flatten(picture, marks)
  const previewUri = await dataUrl(blob)
  return {
    name: markedName(label, blob.type === 'image/png' ? 'png' : 'jpg'),
    mimeType: blob.type,
    dataBase64: previewUri.slice(previewUri.indexOf(',') + 1),
    previewUri,
    size: blob.size,
  }
}

export async function copyMarked(picture: MarkupPicture, marks: readonly Mark[]): Promise<void> {
  const scale = canvasScale(picture.width, picture.height)
  // The promise goes in unresolved: Safari allows a copy only inside the press.
  await navigator.clipboard.write([
    new ClipboardItem({ 'image/png': encode(picture, marks, scale, 'image/png') }),
  ])
}
