import { expect, it } from 'vitest'
import { onOwnServer } from './markup-image-types'
import { pinchOf, pinchView, placePicture, toImagePoint, WHOLE } from './markup-view'

const picture = { width: 800, height: 400 }
const area = { width: 400, height: 600 }

it('fits a large picture in the middle and never enlarges a small one', () => {
  expect(placePicture(picture, area, WHOLE)).toEqual({ scale: 0.5, x: 0, y: 200 })
  expect(placePicture({ width: 40, height: 20 }, area, WHOLE)).toEqual({ scale: 1, x: 180, y: 290 })
})

it('turns a press into a point of the image, held to its edges', () => {
  const placed = placePicture(picture, area, WHOLE)
  expect(toImagePoint({ x: 100, y: 250 }, picture, placed)).toEqual({ x: 200, y: 100 })
  expect(toImagePoint({ x: -50, y: 700 }, picture, placed)).toEqual({ x: 0, y: 400 })
  expect(toImagePoint({ x: 100, y: 190 }, picture, placed, 16)).toEqual({ x: 200, y: 0 })
  expect(toImagePoint({ x: 100, y: 100 }, picture, placed, 16)).toBeNull()
})

it('keeps what is between two fingers between them', () => {
  const placed = placePicture(picture, area, WHOLE)
  const pinch = pinchOf({ x: 150, y: 300 }, { x: 250, y: 300 })
  const start = { view: { zoom: 1, left: placed.x, top: placed.y }, placed, pinch }
  const view = pinchView(start, pinchOf({ x: 0, y: 300 }, { x: 400, y: 300 }))
  expect(view.zoom).toBe(4)
  const zoomed = placePicture(picture, area, view)
  expect(toImagePoint({ x: 200, y: 300 }, picture, zoomed)).toEqual(
    toImagePoint({ x: 200, y: 300 }, picture, placed),
  )
  // Zooming out ends at the whole picture.
  expect(pinchView(start, pinchOf({ x: 199, y: 300 }, { x: 201, y: 300 })).zoom).toBe(1)
})

it('keeps the text being typed in sight when the keyboard takes the space', () => {
  const view = { zoom: 4, left: -600, top: -100 }
  const at = { x: 400, y: 390 }
  const small = { width: 400, height: 250 }
  const placed = placePicture(picture, small, view, at)
  const y = placed.y + at.y * placed.scale
  expect(y).toBeGreaterThan(0)
  expect(y).toBeLessThan(small.height)
})

it('knows its own server from any other site', () => {
  const origin = 'https://podium.example'
  expect(onOwnServer('https://podium.example/files/a.png', origin)).toBe(true)
  expect(onOwnServer('/files/a.png', origin)).toBe(true)
  expect(onOwnServer('https://podium.example.evil.test/a.png', origin)).toBe(false)
  expect(onOwnServer('http://podium.example/a.png', origin)).toBe(false)
  expect(onOwnServer('https://podium.example/a.png', '')).toBe(false)
})
