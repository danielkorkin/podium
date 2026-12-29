# The phone's design system

The look is **Front Row, plain**: system text styles, solid surfaces, and color only where it says
something. See every part in every state in the gallery: Settings, then Gallery, in a development
build. A release build shows it when built with `EXPO_PUBLIC_DEVELOPMENT_SCREENS=1`.

## Rules

1. **Gold means one of two things:** it needs you, or it is the one main action on the screen. Never
   two gold buttons at once, never gold to decorate.
2. **Blue** is working, or done in progress bars. **Red** is failed, stopped or destructive.
3. **Two text colors.** `text` and `textDim`. Color never says something alone; a word says it too.
4. **No numbers in a screen.** Sizes, colors, spacing and durations come from here.
5. **Nothing buzzes because an agent did something.** A vibration answers a touch.

## Tokens

| Need | Use | Not |
|---|---|---|
| A color | `color` from `theme.ts` | a hex value, `palette.ts` |
| Text | `<AppText variant tone strong>` | `fontSize`, `lineHeight` |
| Space between things | `space` | a number |
| Corners | `radius.group`, `.button`, `.sheet`, `.block` | a number |
| Movement | `useMotion()` from `hooks/useMotion` | `Animated` with your own duration |
| Vibration | `haptic.decided()` and the others, by meaning | `expo-haptics` |
| Glass | `<Glass>` or `RoundButton` | `BlurView`, a version check |

- **Colors** live in `palette.ts`: light, dark, and both for Increase Contrast. `palette.test.ts`
  measures every text color on every surface (4.5:1; 7:1 with Increase Contrast). Change a value
  there and the test says whether it can still be read.
- **Names to use:** `bg`, `card`, `sheet`, `raised`, `code`, `pressed`, `text`, `textDim`, `border`,
  `borderStrong`, `accent`, `onAccent`, `needsYou*`, `working*`, `review`, `danger*`. Other names in
  `color` are for old screens and go when those are replaced.
- **Text** follows Dynamic Type along the matching iOS curve. From `LARGE_TEXT_SCALE` up, things
  side by side stack; ask with `useLargeText()`. Use `useScaled()` for a symbol beside text.
- **Glass** is decided once, in `glass.ios.ts`: Liquid Glass on iOS 26, a solid surface before. Do not
  put glass on content, only on bars and buttons that float over it.

### Light and dark

iOS repaints dynamic colors itself, but a view that has a border or a rounded background can keep
the old one. Use `Surface` for anything with a background; it repaints. If you must draw your own
background, look at it while switching the appearance, not only after a restart.

The launch screen is the bare `ground` color, set for light and dark under `expo-splash-screen` in
`app.json`; change it there when `ground` changes. Its image, `launch-blank.png`, is transparent on
purpose: the plugin ignores the color when there is no image.

## Components (`components/kit`)

| Part | When |
|---|---|
| `TaskSquare` | A task's ID, with its state as the color. Only `TaskRow`, `NeedsYouPanel` and the welcome screen draw it. |
| `NeedsYouPanel` | Top of Work and of a project: what waits for the person, longest first. Shows three, then "Show all". Takes its items from the shared "needs you" model, never from a rule of its own. |
| `TaskRow` | A task in any list. |
| `DecisionBlock` | One question with its answers and what each does. One per screen, above everything else. |
| `ListGroup`, `ListRow`, `SwitchRow` | Everything else in rows. A row that opens something has a chevron; one that `acts` does not. |
| `PlaceRows` | Rows that open screens from `navigation/places`. |
| `Button`, `RoundButton` | `primary` once per screen; `secondary`; `plain`; `destructive`. |
| `SectionProgress` | Progress through sub-tasks, one segment each. |
| `Sheet` | A short task that keeps the screen behind it. Anything with its own list or history is a pushed screen. |
| `Menu` | A choice of a few things from a button. |
| `OfflineNotice` | Top of any screen that shows live work. |
| `EmptyState`, `FailedState`, `LoadingRows` | Instead of the content. Say what appears here, or what to do. Show `LoadingRows` only when nothing is saved. |
| `UndoBar` | Drawn by `UndoBarHost`. Do not place it yourself. |

## Answers and merges: the undo hold

`useHeld()` in `client/undo-hold` sends an answer, a reply, an offer or a merge after 6 seconds, with
Undo until then (20 seconds with VoiceOver). Call it instead of the command:

```tsx
const held = useHeld()
held.answer({ sessionId, interactionId, fingerprint, answer, message: 'Answer: Keep the edit' })
```

What it promises, tested in `lib/undo-hold.test.ts` and, against the real server, in
`apps/server/src/modules/effects/submit-once.test.ts`:

- **The question changed or was answered** during the hold: nothing is sent, and the bar says so.
- **Leaving the app** sends at once, in background time from iOS.
- **An answer** that could not be sent is sent later, but only if the same question is still open with
  the same options, and the person is told.
- **A merge**, or anything else that cannot be taken back, is never sent late by itself. It asks again.
- **Never twice.** Each send has its own id and the server applies an id once.
- **Signing out** asks: send it or discard it. Nothing is sent later as somebody else.

Do not use it for anything already reversible (rename, stage, read): apply those at once.

## Navigation

- Tabs are Work, Tasks, Projects, Usage and search (`navigation/NativeTabsShell`). Settings opens from
  the gear (`useSettingsAction`).
- Every new screen is listed in `navigation/places.ts` with its route already made. To build one,
  replace `placeholder('…')` in its route file and remove `soon`; its row then appears for everyone.
- A screen behind a Labs flag names it in `places.ts` as `feature`. Row and screen both follow it.
- Headers are solid (`solidHeaderOptions`). Use `Screen`, which does it, and `sheetOptions` for a
  native sheet. With a large title, use `solidLargeHeaderOptions`: iOS 26 draws that title behind the
  bar, so the bar is clear at rest and solid once the page scrolls.
- `tabLinkHref` lists the links that open a tab.
