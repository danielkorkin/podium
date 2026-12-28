import { describe, expect, it } from 'vitest'
import { canvasScale, isStray, type Mark, markedName, markShapes } from './markup'

const style = { color: '#e5303f', size: 4 }
const paths = (mark: Mark): string[] =>
  markShapes(mark).flatMap((shape) => (shape.kind === 'text' ? [] : [shape.path]))

describe('markShapes', () => {
  it('draws a pen stroke as curves through the midpoints', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 10 },
    ]
    expect(paths({ tool: 'pen', points, ...style })).toEqual(['M 0 0 Q 10 0 15 5 L 20 10'])
  })

  it('draws a press without movement as a dot', () => {
    const point = { x: 5, y: 5 }
    expect(markShapes({ tool: 'pen', points: [point, point], ...style })).toMatchObject([
      { kind: 'fill', width: 0 },
    ])
  })

  it('draws a rectangle the same from either corner', () => {
    const from = { x: 30, y: 20 }
    const to = { x: 10, y: 5 }
    expect(paths({ tool: 'rect', from, to, ...style })).toEqual(
      paths({ tool: 'rect', from: to, to: from, ...style }),
    )
  })

  it('points the arrow head at the end of the drag', () => {
    const shapes = markShapes({
      tool: 'arrow',
      from: { x: 0, y: 0 },
      to: { x: 100, y: 0 },
      ...style,
    })
    expect(shapes).toEqual([
      { kind: 'line', path: 'M 0 0 L 85.6 0', color: style.color, width: 4 },
      { kind: 'fill', path: 'M 100 0 L 82 9 L 82 -9 Z', color: style.color, width: 0 },
    ])
  })

  it('writes only the path tokens the iOS module reads', () => {
    const from = { x: 0.001, y: 1e-9 }
    const to = { x: 1234.5678, y: 99.999 }
    const marks: Mark[] = [
      { tool: 'pen', points: [from, to, from], ...style },
      { tool: 'pen', points: [from], ...style },
      ...(['rect', 'ellipse', 'arrow'] as const).map((tool) => ({ tool, from, to, ...style })),
    ]
    for (const path of marks.flatMap(paths)) {
      expect(path).toMatch(/^M( (-?\d+(\.\d+)?|[MLQCZ]))+$/)
    }
  })

  it('outlines letters in a color that shows around them', () => {
    const text = (color: string) =>
      markShapes({ tool: 'text', at: { x: 1, y: 2 }, text: 'Hi', color, size: 20 })[0]
    expect(text('#e5303f')).toMatchObject({ outline: '#ffffff', outlineWidth: 4, baseline: 9 })
    expect(text('#f5c518')).toMatchObject({ outline: '#16171a' })
  })
})

it('drops a stray press but keeps a dot', () => {
  const point = { x: 1, y: 1 }
  expect(isStray({ tool: 'rect', from: point, to: { x: 3, y: 3 }, ...style })).toBe(true)
  expect(isStray({ tool: 'rect', from: point, to: { x: 30, y: 3 }, ...style })).toBe(false)
  expect(isStray({ tool: 'text', at: point, text: '  ', ...style })).toBe(true)
  expect(isStray({ tool: 'pen', points: [point], ...style })).toBe(false)
})

it('names the new file after the original', () => {
  expect(markedName('screens/login.png', 'png')).toBe('marked-login.png')
  expect(markedName('marked-login.png', 'jpg')).toBe('marked-login.jpg')
  expect(markedName('IMG_1.HEIC', 'jpg')).toBe('marked-IMG_1.jpg')
  expect(markedName('', 'png')).toBe('marked-image.png')
  expect(markedName('.png', 'png')).toBe('marked-image.png')
})

it('shrinks only what is too large to paint', () => {
  expect(canvasScale(1206, 2622)).toBe(1)
  const scale = canvasScale(8064, 6048)
  expect(8064 * scale * 6048 * scale).toBeCloseTo(4096 * 4096, -2)
  // A long screenshot also has to fit the longest side a canvas may have.
  expect(40_000 * canvasScale(1280, 40_000)).toBeLessThanOrEqual(16_384)
})
