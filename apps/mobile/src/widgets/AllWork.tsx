import { HStack, Image, Rectangle, Spacer, Text, VStack } from '@expo/ui/swift-ui'
import {
  accessibilityElement,
  accessibilityHidden,
  accessibilityHint,
  accessibilityLabel,
  activityBackgroundTint,
  background,
  clipShape,
  contentTransition,
  dynamicTypeSize,
  font,
  foregroundStyle,
  frame,
  layoutPriority,
  lineLimit,
  minimumScaleFactor,
  monospacedDigit,
  multilineTextAlignment,
  opacity,
  padding,
  resizable,
  shapes,
} from '@expo/ui/swift-ui/modifiers'
import { createLiveActivity, type LiveActivityEnvironment } from 'expo-widgets'
import type { ColorValue } from 'react-native'
import { ALL_WORK_WIDGET, type AllWorkProps } from './all-work-props'
import { withMark } from './mark'

/**
 * The one Live Activity: every agent the member owns, in one card. It answers three things in
 * order: does anything need me, what does it ask, and how far is that task.
 *
 * A 'widget' function is compiled to a string and runs inside the widget extension, not in the
 * app. It can use @expo/ui, its arguments and nothing else from this module, so its colors are
 * copies of `theme/palette.ts` and the mark is put into the string by `withMark`.
 */
function AllWork(props: AllWorkProps, environment: LiveActivityEnvironment) {
  'widget'
  const { needs, top, waiting, working } = props
  const stale = environment.isStale === true

  // iOS picks the value itself, in the island, on the Lock Screen and in Always On.
  // `environment.colorScheme` and `isLuminanceReduced` cannot be used for it: expo-widgets reads
  // them once, outside the card, so they are always "light" and false.
  const color = (light: string, dark: string, highLight = light, highDark = dark) =>
    ({
      dynamic: { light, dark, highContrastLight: highLight, highContrastDark: highDark },
    }) as unknown as ColorValue
  const sheet = color('#ffffff', '#1a1c20', '#ffffff', '#141518')
  const ink = color('#0d0e10', '#f2f3f5', '#000000', '#ffffff')
  const quiet = color('#50535b', '#adb2bb', '#33363c', '#d3d7de')
  const goldText = color('#6b490f', '#e1bf86', '#4f350a', '#efd5a6')
  const blueText = color('#1d4ed8', '#8fb2ff', '#1a3fa8', '#b3cbff')
  const redText = color('#a81d14', '#ff9299', '#83150e', '#ffb8bd')
  const gold = color('#d9b477', '#d9b477')
  const blue = color('#2f6bff', '#6f9dff', '#1d4ed8', '#8fb2ff')
  const review = color('#0369a1', '#4db2ea', '#024d76', '#8fd0f5')
  const rest = color('#e6e7ec', '#33363e', '#c3c6ce', '#6d717b')

  const small = font({ textStyle: 'footnote' })
  const smallBold = font({ textStyle: 'footnote', weight: 'semibold' })
  // The card may be 160 points high at most, so text grows up to what still fits.
  const growth = dynamicTypeSize({ max: 'xxLarge' })

  const allDone = waiting === 0 && working === 0
  const finished = allDone && (top === null || top.done >= top.total)
  const count = waiting === 1 ? '1 needs you' : `${waiting} need you`
  const busy = `${working} working`
  const state = waiting > 0 ? count : working > 0 ? busy : finished ? 'All done' : 'Nothing running'
  const question = needs
    ? (needs.text ?? (needs.title ? `${needs.title} needs you` : 'An agent needs you'))
    : (top?.title ??
      (working === 1
        ? '1 agent is working'
        : working > 1
          ? `${working} agents are working`
          : 'Nothing needs you'))
  const about = top
    ? needs
      ? (top.title ?? top.ref)
      : (top.ref ?? null)
    : needs?.text
      ? needs.title
      : null
  const progress = top && top.total > 0 ? `${top.done} of ${top.total} done` : null

  const link = needs?.sessionId
    ? `podium://session/${encodeURIComponent(needs.sessionId)}`
    : (needs?.issueId ?? top?.issueId)
      ? `podium://issue/${encodeURIComponent((needs?.issueId ?? top?.issueId) as string)}`
      : 'podium://'

  const mark = (size: number) => (
    <Image
      uiImage="podium-mark"
      modifiers={[resizable(), frame({ width: size, height: size }), accessibilityHidden()]}
    />
  )

  // The system counts, so the time is right between two updates.
  const now = Date.now()
  const began = needs?.since ? Math.min(new Date(needs.since).getTime(), now) : Number.NaN
  const wait = Number.isNaN(began) ? null : (
    <Text
      date={new Date(began)}
      dateStyle="timer"
      // Read by our patch of expo-widgets: from iOS 18 on, whole minutes, hours or days.
      {...{ elapsed: true }}
      modifiers={[
        smallBold,
        monospacedDigit(),
        accessibilityHint('How long the first one has waited'),
        foregroundStyle(stale ? quiet : goldText),
        multilineTextAlignment('trailing'),
        lineLimit(1),
        minimumScaleFactor(0.75),
        // The width chooses the short wording ("49 min"). A timer takes all it is offered.
        frame({ maxWidth: 64, alignment: 'trailing' }),
        layoutPriority(1),
      ]}
    />
  )
  const lastSeen = (
    <HStack
      spacing={3}
      modifiers={[accessibilityElement('combine'), lineLimit(1), layoutPriority(1)]}
    >
      <Text modifiers={[small, foregroundStyle(quiet)]}>Last update</Text>
      <Text
        date={new Date(props.updatedAt)}
        dateStyle="time"
        modifiers={[small, foregroundStyle(quiet)]}
      />
    </HStack>
  )

  // Shape as well as color says what kind of thing waits.
  const symbol =
    needs?.kind === 'error' ? (
      <Image
        systemName="exclamationmark.triangle.fill"
        modifiers={[
          font({ textStyle: 'subheadline', weight: 'semibold' }),
          foregroundStyle(redText),
          accessibilityLabel('Error'),
        ]}
      />
    ) : needs?.kind === 'offer' || finished ? (
      <Image
        systemName="checkmark.circle.fill"
        modifiers={[
          font({ textStyle: 'subheadline', weight: 'semibold' }),
          foregroundStyle(blueText),
          accessibilityLabel(finished ? 'All done' : 'Ready'),
        ]}
      />
    ) : null
  const headline = (
    <HStack alignment="firstTextBaseline" spacing={6}>
      {symbol}
      <Text
        modifiers={[
          font({ textStyle: 'headline' }),
          foregroundStyle(ink),
          lineLimit(2),
          minimumScaleFactor(0.9),
          multilineTextAlignment('leading'),
          frame({ maxWidth: Number.POSITIVE_INFINITY, alignment: 'leading' }),
        ]}
      >
        {question}
      </Text>
    </HStack>
  )

  // One piece for each step while they can be told apart, else twenty in proportion.
  const bar = () => {
    if (!top || top.total <= 0) return null
    const other = Math.max(0, top.total - top.done - top.working - top.waiting)
    const parts = [
      { n: top.done, fill: blue },
      { n: top.working, fill: review },
      { n: top.waiting, fill: gold },
      { n: other, fill: rest },
    ].filter((part) => part.n > 0)
    const each = top.total <= 10
    const pieces: { fill: ColorValue; key: string; gap: boolean }[] = []
    parts.forEach((part, index) => {
      const n = each ? part.n : Math.max(1, Math.round((part.n / top.total) * 20))
      for (let i = 0; i < n; i++)
        pieces.push({
          fill: part.fill,
          key: `${index}-${i}`,
          gap: pieces.length > 0 && (each || i === 0),
        })
    })
    const say = [progress, top.working ? `${top.working} in progress` : '']
      .concat(top.waiting ? `${top.waiting} waiting for you` : '')
      .filter(Boolean)
      .join(', ')
    return (
      <HStack
        spacing={0}
        modifiers={[
          frame({ height: 6 }),
          clipShape('capsule'),
          opacity(stale ? 0.55 : 1),
          accessibilityElement('ignore'),
          accessibilityLabel(say),
        ]}
      >
        {pieces.map((piece) => (
          <Rectangle
            key={piece.key}
            modifiers={[foregroundStyle(piece.fill), padding({ leading: piece.gap ? 3 : 0 })]}
          />
        ))}
      </HStack>
    )
  }

  const footnote = (text: string | null) =>
    text ? <Text modifiers={[small, foregroundStyle(quiet), lineLimit(1)]}>{text}</Text> : null

  const status = (
    <HStack
      spacing={4}
      modifiers={[
        accessibilityElement('ignore'),
        accessibilityLabel(waiting > 0 && working > 0 ? `${count}, ${busy}` : state),
      ]}
    >
      <Text
        modifiers={[
          smallBold,
          foregroundStyle(waiting > 0 ? (stale ? quiet : goldText) : ink),
          lineLimit(1),
          layoutPriority(1),
        ]}
      >
        {state}
      </Text>
      {waiting > 0 && working > 0 ? (
        <Text modifiers={[small, foregroundStyle(quiet), lineLimit(1)]}>{`· ${busy}`}</Text>
      ) : null}
    </HStack>
  )

  const badge = (
    <Text
      modifiers={[
        font({ size: 14, weight: 'bold' }),
        monospacedDigit(),
        foregroundStyle('#16171a'),
        contentTransition('numericText'),
        padding({ horizontal: 7, vertical: 2 }),
        background(stale ? quiet : gold, shapes.capsule()),
        accessibilityLabel(count),
      ]}
    >
      {`${waiting}`}
    </Text>
  )
  const quietCount =
    working > 0 ? (
      <Text
        modifiers={[
          font({ size: 15, weight: 'semibold' }),
          monospacedDigit(),
          foregroundStyle(quiet),
          contentTransition('numericText'),
          accessibilityLabel(busy),
        ]}
      >
        {`${working}`}
      </Text>
    ) : (
      <Image
        systemName="checkmark"
        modifiers={[
          font({ size: 14, weight: 'bold' }),
          foregroundStyle(blueText),
          accessibilityLabel('Nothing needs you'),
        ]}
      />
    )

  return {
    // Read by our patch of expo-widgets: iOS takes the island's link only on the island itself.
    url: link,
    banner: (
      <VStack
        alignment="leading"
        spacing={9}
        modifiers={[
          padding({ horizontal: 16, vertical: 14 }),
          growth,
          activityBackgroundTint(sheet),
        ]}
      >
        <HStack spacing={8}>
          {mark(20)}
          {status}
          <Spacer minLength={8} />
          {stale ? lastSeen : wait}
        </HStack>
        {headline}
        {bar()}
        {about || progress ? (
          <HStack spacing={12}>
            {footnote(about ?? progress)}
            <Spacer minLength={0} />
            {about && progress ? (
              <Text
                modifiers={[
                  small,
                  foregroundStyle(quiet),
                  lineLimit(1),
                  layoutPriority(1),
                  accessibilityHidden(),
                ]}
              >
                {progress}
              </Text>
            ) : null}
          </HStack>
        ) : null}
      </VStack>
    ),
    compactLeading: mark(23),
    compactTrailing: waiting > 0 ? badge : quietCount,
    minimal:
      waiting > 0 ? (
        <Text
          modifiers={[
            font({ size: waiting > 9 ? 12 : 14, weight: 'bold' }),
            monospacedDigit(),
            foregroundStyle('#16171a'),
            // The minimal island is a small circle: padding would leave no room for the number.
            frame({ width: 24, height: 24 }),
            background(stale ? quiet : gold, shapes.circle()),
            accessibilityLabel(count),
          ]}
        >
          {waiting > 99 ? '99+' : `${waiting}`}
        </Text>
      ) : (
        mark(22)
      ),
    expandedLeading: (
      <HStack spacing={waiting > 9 ? 5 : 8} modifiers={[padding({ leading: 6 })]}>
        {mark(24)}
        <Text
          modifiers={[
            // Two digits need the smaller size to fit beside the camera.
            font({ size: waiting > 9 ? 13 : 14, weight: 'semibold' }),
            foregroundStyle(waiting > 0 ? (stale ? quiet : goldText) : ink),
            lineLimit(1),
            minimumScaleFactor(0.8),
          ]}
        >
          {state}
        </Text>
      </HStack>
    ),
    expandedTrailing: (
      <HStack modifiers={[padding({ trailing: 6 }), frame({ minHeight: 24 }), growth]}>
        {waiting > 0 && working > 0 ? footnote(busy) : null}
      </HStack>
    ),
    expandedBottom: (
      <VStack
        alignment="leading"
        spacing={9}
        modifiers={[padding({ horizontal: 6, top: 2, bottom: 4 }), growth]}
      >
        {headline}
        {bar()}
        <HStack spacing={12}>
          {footnote(about ?? progress)}
          <Spacer minLength={0} />
          {stale ? lastSeen : needs ? wait : about ? footnote(progress) : null}
        </HStack>
      </VStack>
    ),
  }
}

export const allWorkActivity = createLiveActivity<AllWorkProps>(ALL_WORK_WIDGET, withMark(AllWork))
