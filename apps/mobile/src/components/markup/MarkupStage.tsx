import {
  isStray,
  type Mark,
  type MarkShape,
  type MarkTool,
  markShapes,
  type Point,
} from '@podium/client-core/markup'
import { memo, useRef, useState } from 'react'
import { Image, Platform, StyleSheet, View } from 'react-native'
import {
  GestureDetector,
  GestureStateManager,
  type GestureTouchEvent,
  useManualGesture,
} from 'react-native-gesture-handler'
import Svg, { Path, Text as SvgText } from 'react-native-svg'
import type { MarkupPicture } from '../../lib/markup-image-types'
import {
  type Pinch,
  pinchOf,
  pinchView,
  placePicture,
  type Size,
  toImagePoint,
  WHOLE,
} from '../../lib/markup-view'
import { fontFaces } from '../../theme/font-family'

/** Sizes on screen, in points; a mark keeps the look it was drawn with. */
const LINE = 4
const LETTERS = 20
/** How far beside the picture a stroke may still start. */
const BESIDE = 16

function Shape({ shape }: { shape: MarkShape }) {
  if (shape.kind === 'text') {
    const letters = {
      x: shape.x,
      y: shape.baseline,
      fontSize: shape.size,
      fontFamily: fontFaces.sansSemiBold,
      // iOS looks a face up by family and weight; a browser would thicken it again.
      ...(Platform.OS === 'ios' ? { fontWeight: '600' as const } : {}),
    }
    return (
      <>
        <SvgText
          {...letters}
          fill="none"
          stroke={shape.outline}
          strokeWidth={shape.outlineWidth}
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          {shape.text}
        </SvgText>
        <SvgText {...letters} fill={shape.color}>
          {shape.text}
        </SvgText>
      </>
    )
  }
  return shape.kind === 'fill' ? (
    <Path d={shape.path} fill={shape.color} />
  ) : (
    <Path
      d={shape.path}
      fill="none"
      stroke={shape.color}
      strokeWidth={shape.width}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  )
}

/** Marks over the part of the picture in sight. Drawn at screen size, so they stay
 *  sharp when zoomed in and never need a surface as large as the picture. */
const Marks = memo(function Marks({
  marks,
  width,
  height,
  viewBox,
}: {
  marks: readonly Mark[]
  width: number
  height: number
  viewBox: string
}) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width={width} height={height} viewBox={viewBox}>
        {marks.flatMap((mark, at) =>
          markShapes(mark).map((shape, part) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: marks are only added and removed at the end.
            <Shape key={`${at}:${part}`} shape={shape} />
          )),
        )}
      </Svg>
    </View>
  )
})

/**
 * The picture and the fingers on it. One finger draws; two move and zoom the
 * picture, and whatever the first one had begun is dropped.
 */
export function MarkupStage({
  picture,
  label,
  marks,
  typing,
  tool,
  color,
  disabled,
  onMark,
  onText,
}: {
  picture: MarkupPicture
  label: string
  marks: readonly Mark[]
  /** Text still being typed, shown where it will land. */
  typing: Extract<Mark, { tool: 'text' }> | null
  tool: MarkTool
  color: string
  disabled: boolean
  onMark: (mark: Mark) => void
  /** A press with the text tool, and the letter height that looks right there. */
  onText: (at: Point, size: number) => void
}) {
  const [area, setArea] = useState<Size | null>(null)
  const [view, setView] = useState(WHOLE)
  const [drawing, setDrawing] = useState<Mark | null>(null)
  const placed = area ? placePicture(picture, area, view, typing?.at) : null

  // Fingers report faster than React draws, so what they build lives in refs.
  const live = useRef<Mark | null>(null)
  const fingers = useRef(new Map<number, Point>())
  const pressed = useRef<Point | null>(null)
  const pinch = useRef<{ from: Parameters<typeof pinchView>[0]; ids: [number, number] } | null>(
    null,
  )
  const shown = useRef({ view, placed })
  shown.current = { view, placed }

  const draw = (mark: Mark | null): void => {
    live.current = mark
    setDrawing(mark)
  }
  const startPinch = (): void => {
    const [a, b] = [...fingers.current]
    const { placed: at, view: from } = shown.current
    if (!a || !b || !at) return
    // The picture may sit elsewhere than its view asked for; start from what is seen.
    pinch.current = {
      from: {
        view: { zoom: from.zoom, left: at.x, top: at.y },
        placed: at,
        pinch: pinchOf(a[1], b[1]),
      },
      ids: [a[0], b[0]],
    }
  }
  const onDown = (event: GestureTouchEvent): void => {
    if (fingers.current.size === 0) GestureStateManager.activate(event.handlerTag)
    for (const touch of event.changedTouches) fingers.current.set(touch.id, touch)
    const at = shown.current.placed
    if (disabled || !at) return
    if (fingers.current.size > 1) {
      draw(null)
      pressed.current = null
      if (!pinch.current) startPinch()
      return
    }
    const touch = event.changedTouches[0]
    const point = touch && toImagePoint(touch, picture, at, BESIDE)
    if (!point) return
    if (tool === 'text') {
      pressed.current = point
      return
    }
    const style = { color, size: LINE / at.scale }
    draw(
      tool === 'pen'
        ? { tool, points: [point], ...style }
        : { tool, from: point, to: point, ...style },
    )
  }
  const onMove = (event: GestureTouchEvent): void => {
    for (const touch of event.changedTouches) {
      if (fingers.current.has(touch.id)) fingers.current.set(touch.id, touch)
    }
    if (pinch.current) {
      const { from, ids } = pinch.current
      const a = fingers.current.get(ids[0])
      const b = fingers.current.get(ids[1])
      if (a && b) {
        const now: Pinch = pinchOf(a, b)
        setView(pinchView(from, now))
      }
      return
    }
    const mark = live.current
    const touch = event.changedTouches[0]
    const at = shown.current.placed
    if (!mark || mark.tool === 'text' || !touch || !at) return
    const point = toImagePoint(touch, picture, at)
    if (!point) return
    draw(
      mark.tool === 'pen' ? { ...mark, points: [...mark.points, point] } : { ...mark, to: point },
    )
  }
  const onEnd = (event: GestureTouchEvent, kept: boolean): void => {
    for (const touch of event.changedTouches) fingers.current.delete(touch.id)
    const mark = live.current
    const press = pressed.current
    draw(null)
    pressed.current = null
    if (pinch.current) {
      // The finger left behind must not start to draw.
      if (fingers.current.size === 0) pinch.current = null
    } else if (kept && mark && !isStray(mark)) onMark(mark)
    else if (kept && press && placed) onText(press, LETTERS / placed.scale)
    if (fingers.current.size === 0) GestureStateManager.deactivate(event.handlerTag)
  }
  const gesture = useManualGesture({
    disableReanimated: true,
    onTouchesDown: (event) => onDown(event),
    onTouchesMove: (event) => onMove(event),
    onTouchesUp: (event) => onEnd(event, true),
    onTouchesCancel: (event) => onEnd(event, false),
  })

  const width = placed ? picture.width * placed.scale : 0
  const height = placed ? picture.height * placed.scale : 0
  const window =
    area && placed
      ? {
          left: Math.max(0, placed.x),
          top: Math.max(0, placed.y),
          width: Math.min(area.width, width),
          height: Math.min(area.height, height),
        }
      : null
  const over =
    window && placed
      ? {
          width: window.width,
          height: window.height,
          viewBox: [
            (window.left - placed.x) / placed.scale,
            (window.top - placed.y) / placed.scale,
            window.width / placed.scale,
            window.height / placed.scale,
          ].join(' '),
        }
      : null
  return (
    <GestureDetector gesture={gesture} touchAction="none" userSelect="none">
      <View
        style={styles.area}
        collapsable={false}
        testID="markup-area"
        onLayout={({ nativeEvent: { layout } }) =>
          setArea({ width: layout.width, height: layout.height })
        }
      >
        {window && placed && over ? (
          <View style={[styles.window, window]}>
            <Image
              source={{ uri: picture.uri }}
              accessibilityLabel={label}
              resizeMode="stretch"
              style={{
                position: 'absolute',
                left: placed.x - window.left,
                top: placed.y - window.top,
                width,
                height,
              }}
            />
            <Marks marks={marks} {...over} />
            {(drawing ?? typing) ? <Marks marks={[(drawing ?? typing) as Mark]} {...over} /> : null}
          </View>
        ) : null}
      </View>
    </GestureDetector>
  )
}

const styles = StyleSheet.create({
  area: { flex: 1, overflow: 'hidden' },
  window: { position: 'absolute', overflow: 'hidden' },
})
