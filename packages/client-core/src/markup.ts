/**
 * DRAWING ON AN IMAGE: the marks, and the shapes they are painted as (POD-10, POD-80).
 *
 * Every coordinate and width is in the image's own pixels. A mark is turned into
 * plain shapes here, once, and every painter draws those: SVG while the person
 * draws, a canvas or the iOS module for the finished file. So the file cannot
 * look different from what was drawn.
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

/** Letters get an outline so they read over any picture. */
export function textOutline(color: string): string {
  return color === '#f5c518' ? '#16171a' : '#ffffff'
}

/** One thing to paint. Colors are `#rrggbb`. */
export type MarkShape =
  | {
      kind: 'line' | 'fill'
      /** SVG path data using only absolute M, L, Q, C and Z, every token
       *  separated by one space: the iOS module reads exactly this. */
      path: string
      color: string
      /** Line width, with round caps and joins. 0 for a fill. */
      width: number
    }
  | {
      kind: 'text'
      text: string
      x: number
      /** Where the letters stand, not their middle. */
      baseline: number
      size: number
      color: string
      /** Painted under the letters, `outlineWidth` wide, with round joins. */
      outline: string
      outlineWidth: number
    }

const n = (value: number): string => String(Math.round(value * 100) / 100)
const at = (point: Point): string => `${n(point.x)} ${n(point.y)}`

function ellipsePath(center: Point, rx: number, ry: number): string {
  // The distance at which a cubic curve follows a quarter circle.
  const k = 0.5522847498
  const { x, y } = center
  const p = (dx: number, dy: number): string => at({ x: x + dx * rx, y: y + dy * ry })
  return [
    `M ${p(1, 0)}`,
    `C ${p(1, k)} ${p(k, 1)} ${p(0, 1)}`,
    `C ${p(-k, 1)} ${p(-1, k)} ${p(-1, 0)}`,
    `C ${p(-1, -k)} ${p(-k, -1)} ${p(0, -1)}`,
    `C ${p(k, -1)} ${p(1, -k)} ${p(1, 0)}`,
    'Z',
  ].join(' ')
}

function penShapes(points: readonly Point[], color: string, size: number): MarkShape[] {
  const first = points[0]
  const last = points[points.length - 1]
  if (!first || !last) return []
  if (points.every((point) => point.x === first.x && point.y === first.y)) {
    return [{ kind: 'fill', path: ellipsePath(first, size / 2, size / 2), color, width: 0 }]
  }
  const parts = [`M ${at(first)}`]
  // Curves through the midpoints: a fast stroke has few points and would show corners.
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i] as Point
    const b = points[i + 1] as Point
    parts.push(`Q ${at(a)} ${at({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })}`)
  }
  parts.push(`L ${at(last)}`)
  return [{ kind: 'line', path: parts.join(' '), color, width: size }]
}

function arrowShapes(from: Point, to: Point, color: string, size: number): MarkShape[] {
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  if (length === 0) return []
  const head = Math.min(size * 4.5, length * 0.6)
  const angle = Math.atan2(to.y - from.y, to.x - from.x)
  const along = (distance: number, side: number): Point => ({
    x: to.x - Math.cos(angle) * distance - Math.sin(angle) * side,
    y: to.y - Math.sin(angle) * distance + Math.cos(angle) * side,
  })
  return [
    // The shaft ends inside the head, so its round cap never blunts the tip.
    { kind: 'line', path: `M ${at(from)} L ${at(along(head * 0.8, 0))}`, color, width: size },
    {
      kind: 'fill',
      path: `M ${at(to)} L ${at(along(head, head * 0.5))} L ${at(along(head, -head * 0.5))} Z`,
      color,
      width: 0,
    },
  ]
}

export function markShapes(mark: Mark): MarkShape[] {
  const { color, size } = mark
  if (mark.tool === 'pen') return penShapes(mark.points, color, size)
  if (mark.tool === 'arrow') return arrowShapes(mark.from, mark.to, color, size)
  if (mark.tool === 'text') {
    return [
      {
        kind: 'text',
        text: mark.text,
        x: mark.at.x,
        // Half a capital letter below the press, so the letters are centered on it.
        baseline: mark.at.y + size * 0.35,
        size,
        color,
        outline: textOutline(color),
        outlineWidth: size / 5,
      },
    ]
  }
  const left = Math.min(mark.from.x, mark.to.x)
  const top = Math.min(mark.from.y, mark.to.y)
  const right = Math.max(mark.from.x, mark.to.x)
  const bottom = Math.max(mark.from.y, mark.to.y)
  const path =
    mark.tool === 'rect'
      ? `M ${n(left)} ${n(top)} L ${n(right)} ${n(top)} L ${n(right)} ${n(bottom)} L ${n(left)} ${n(bottom)} Z`
      : ellipsePath(
          { x: (left + right) / 2, y: (top + bottom) / 2 },
          (right - left) / 2,
          (bottom - top) / 2,
        )
  return [{ kind: 'line', path, color, width: size }]
}

/** A shape smaller than its own line is a stray press, not a mark. */
export function isStray(mark: Mark): boolean {
  if (mark.tool === 'pen') return mark.points.length === 0
  if (mark.tool === 'text') return mark.text.trim() === ''
  return Math.hypot(mark.to.x - mark.from.x, mark.to.y - mark.from.y) < mark.size * 1.5
}

/** iOS Safari draws nothing on a canvas larger than this, and an iPhone may stop
 *  an app that holds a larger picture unpacked. */
const MAX_CANVAS_AREA = 4096 * 4096
const MAX_CANVAS_SIDE = 16_384

/** How much of its own size an image may keep when it is painted. */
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
