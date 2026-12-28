import type { Point } from '@podium/client-core/markup'

/** How a picture sits in the drawing area: fitted, or zoomed in and moved. */

export interface Size {
  width: number
  height: number
}

export interface MarkupView {
  /** 1 shows the whole picture. */
  zoom: number
  /** Where the picture's corner is, in the area. Used only along a side that overflows. */
  left: number
  top: number
}

export interface Placement extends Point {
  /** Points on screen per image pixel. */
  scale: number
}

export const WHOLE: MarkupView = { zoom: 1, left: 0, top: 0 }
const MAX_ZOOM = 6

function along(size: number, area: number, wanted: number): number {
  if (size <= area) return (area - size) / 2
  return Math.min(0, Math.max(area - size, wanted))
}

/** `keep` is a point of the image that must stay in sight. */
export function placePicture(picture: Size, area: Size, view: MarkupView, keep?: Point): Placement {
  const fit = Math.min(1, area.width / picture.width, area.height / picture.height)
  const scale = Math.max(fit * view.zoom, 1e-6)
  let { left, top } = view
  if (keep) {
    const margin = 32
    left = Math.min(area.width - margin, Math.max(margin, left + keep.x * scale)) - keep.x * scale
    top = Math.min(area.height - margin, Math.max(margin, top + keep.y * scale)) - keep.y * scale
  }
  return {
    scale,
    x: along(picture.width * scale, area.width, left),
    y: along(picture.height * scale, area.height, top),
  }
}

/** A press in the area as a point of the image, held to its edges. Null when the
 *  press is clearly beside the picture. */
export function toImagePoint(
  press: Point,
  picture: Size,
  placed: Placement,
  beside = Number.POSITIVE_INFINITY,
): Point | null {
  const x = (press.x - placed.x) / placed.scale
  const y = (press.y - placed.y) / placed.scale
  const slack = beside / placed.scale
  if (x < -slack || y < -slack || x > picture.width + slack || y > picture.height + slack) {
    return null
  }
  return {
    x: Math.min(picture.width, Math.max(0, x)),
    y: Math.min(picture.height, Math.max(0, y)),
  }
}

export interface Pinch {
  middle: Point
  distance: number
}

export function pinchOf(a: Point, b: Point): Pinch {
  return {
    middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
  }
}

/** Two fingers move and zoom at once: what was between them stays between them. */
export function pinchView(
  start: { view: MarkupView; placed: Placement; pinch: Pinch },
  now: Pinch,
): MarkupView {
  const zoom = Math.min(
    MAX_ZOOM,
    Math.max(1, (start.view.zoom * now.distance) / start.pinch.distance),
  )
  const grown = zoom / start.view.zoom
  return {
    zoom,
    left: now.middle.x - (start.pinch.middle.x - start.placed.x) * grown,
    top: now.middle.y - (start.pinch.middle.y - start.placed.y) * grown,
  }
}
