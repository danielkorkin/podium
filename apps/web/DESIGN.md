---
name: Podium
description: Mission control for coding agents. Ink and bisque instrument UI, refined and restrained
colors:
  bisque: "#d9b477"
  bronze: "#7a6134"
  bisque-rim-dark: "#e8ca97"
  bisque-rim-paper: "#b08c4e"
  warning-yellow: "#f5c518"
  ochre: "#8a6200"
  dark-ink: "#16171a"
  panel-ink: "#23262d"
  chip-ink: "#252830"
  engraved-ink: "#191a1e"
  bar-ink: "#1b1d21"
  tabstrip-ink: "#202228"
  rail-ink: "#1e2024"
  alert-red: "#e5303f"
  alert-red-paper: "#c81e2b"
  accent-blue: "#2a62f0"
  live-blue: "#6f9dff"
  royal-blue: "#1d4ed8"
  proposal: "#bf9fd0"
  proposal-paper: "#7c4d92"
  ink-strong: "#f2f3f5"
  ink: "#d7dae0"
  ink-muted: "#a8adb6"
  ink-dim: "#949aa4"
  ink-faint: "#757b86"
  hairline-soft: "#24272d"
  hairline-bar: "#26292f"
  border-strong: "#3a3f48"
  claude-terracotta: "#d97757"
  paper-ground: "#f2f1ed"
  paper-chrome: "#f7f7f5"
  paper-column: "#f4f3f0"
  paper-rail: "#eceae4"
  paper-sheet: "#ffffff"
  paper-ink: "#1d1c19"
  paper-dim: "#67655d"
  paper-faint: "#85837b"
typography:
  subject:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "22px"
    fontWeight: 600
    lineHeight: 1.2
  title:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.3
  reading:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: "25px"
  primary:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: "18px"
  secondary:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: "16px"
  micro:
    fontFamily: "Geist Mono Variable, ui-monospace, monospace"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: "14px"
  badge:
    fontFamily: "Geist Mono Variable, ui-monospace, monospace"
    fontSize: "10px"
    fontWeight: 600
    lineHeight: "14px"
shell:
  topbarHeight: "48px"
  statusStripHeight: "28px"
  sectionBarHeight: "36px"
  tabStripHeight: "42px"
  sheetGap: "14px"
  sheetMaxWidth: "1180px"
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
  xl: "12px"
components:
  button-primary:
    backgroundColor: "{colors.bisque}"
    textColor: "{colors.dark-ink}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 10px"
  button-outline:
    backgroundColor: "{colors.chip-ink}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 10px"
  button-ghost:
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 10px"
  button-destructive:
    textColor: "#ff7d85"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 10px"
  input:
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "4px 10px"
---

# Design System: Podium

The values live in `src/index.css`; this page says what each is for. If the two disagree, the
code is right and this page has a bug. `bun run lint:web-style-tokens` stops new values outside
the scales, and `src/app/theme-tokens.test.ts` computes the contrast ratios.

## 1. Overview

**Creative North Star: "The Podium"**

A stage where the work performs and the operator conducts. Dozens of agents run at once; the interface is the podium the conductor stands on: everything visible at a glance, nothing shouting for attention it hasn't earned. Bisque (#d9b477), a soft gold, marks the primary action and the one thing that needs you now, against a neutral chassis. The system is fast, calm, precise and technical, with terminal honesty at its core: real PTYs framed by chrome that recedes.

Dark ("Dark Ink") and light ("Paper") are equals. Every screen is designed and checked in both.

This system explicitly rejects the SaaS dashboard cliché (metric-card grids, gradient accents, marketing gloss), the AI-chat startup look (bubbles, sparkles, purple gradients), enterprise DevOps sprawl (cluttered toolbars, inconsistent panels), and Electron-app blandness (a website in a frame). Podium is an instrument, not a website.

**Key Characteristics:**
- Compact type, 13px for what you read first and 12px for what supports it; density is a feature, not a compromise
- One soft gold used as signal, never as decoration
- Surfaces separated by tonal tier and hairline seam; the window's one large resting shadow is spent on the stage
- Neutral task surfaces, with color reserved for state and agent identity
- Stillness means "needs you"; the only perpetual motion is something actually working

## 2. Colors

### Ink is not fill
The same meaning needs two values: one to fill a shape and one to write a word. Most color contrast mistakes come from using the first as the second.

| Meaning | Fill, dot, border | Text in CSS | Text in a class |
|---|---|---|---|
| Primary, attention | `--primary` | `--attention` | `text-primary`, `text-attention` |
| Destructive, error | `--destructive` | `--destructive-ink` | `text-destructive` |
| Success, done | `--success` | `--success-ink` | `text-success` |
| Info | `--info` | `--info-ink` | `text-info` |

The `text-*` classes already resolve to the ink. In a stylesheet, write the ink token yourself.

### Accent
- **Bisque** (#d9b477, both themes): primary buttons, the active ring, every accent fill. Ink on bisque is always the theme's darkest ink, never white. `--primary-rim` draws a 1px edge around the fill: #b08c4e on paper, #e8ca97 on dark.
- **Attention**: bisque as text. On dark it is bisque itself (9.2:1 on the ground). On paper bisque is unreadable as text, so attention is **Bronze** (#7a6134, 5.2:1).
- **Warning**: #f5c518 on dark, Ochre #8a6200 on paper. The saturated warm is an alarm; bisque is the material.

### State
- **Alert Red** (#e5303f dark, #c81e2b paper): destructive actions and errors only. As text, #ff7d85 and #b81824. Use sparingly so it stays alarming.
- **Accent Blue** (#2a62f0): info, host health and quota meters, in both themes. Podium has no green; blue is the calm "all good". **Royal Blue** (#1d4ed8) is success on paper and the solid success band in both themes, so a done band and a running band can sit side by side in one meter.
- **Live** (`--live`): something is running now. #6f9dff on dark, #2a62f0 on paper.
- **Proposal** (`--proposal`: #bf9fd0 dark, #7c4d92 paper): a task an agent proposed and nobody has accepted. A muted plum: its own hue, so it is not mistaken for a state, and quiet, because nothing is waiting on it.

### Identity
- **Claude Terracotta** (#d97757 dark, #b8532e paper): the Claude mark only. On paper it is just under 4.5:1 on the ground, so do not write sentences in it.
- **Neutral** (`--neutral`): neutral surface mixes, borders and selection.

### Surfaces
- **Dark Ink**, darkest first: ground `#16171a` → work list and right dock (`--engraved`) `#191a1e` → command bar and status strip (`--bar`) `#1b1d21` → icon rail (`--rail`) `#1e2024` → tab strip `#202228` → stage, cards, popovers (`--card`) `#23262d` → chip `#252830` → active cell (`--secondary`) `#2c3038`.
- **Paper**, darkest first: icon rail `#eceae4` → ground `#f2f1ed` → work list `#f4f3f0` → command bar and status strip `#f7f7f5` → tab strip `#faf9f7` → stage, cards, chips, popovers `#ffffff`. Warm stone, never cool grey; every neutral and every shadow is one ink, #1d1c19.
- **Seams**, faintest first: `--hairline-soft` (row rules), `--border` and `--hairline-bar` (panel seams), `--border-strong` (chip and field edges).

### The text ramp
| Token | For | Dark | Paper | Ratio on the ground, dark · paper |
|---|---|---|---|---|
| `--text-strong` | selected titles, headers | #f2f3f5 | #1d1c19 | 16.1 · 15.1 |
| `--foreground` | body | #d7dae0 | #38362f | 12.8 · 10.7 |
| `--muted-foreground` | secondary text | #a8adb6 | #5f5d55 | 7.9 · 5.8 |
| `--text-dim`, `--label` | times, hints, placeholders, section labels | #949aa4 | #67655d | 6.3 · 5.2 |
| `--text-faint` | icons and marks, **never words** | #757b86 | #85837b | 4.2 · 3.4 |

### Named Rules
**The Signal Rule.** Bisque marks the primary action or the thing waiting on you, one voice per screen region. If it appears somewhere nothing is asked of the operator, it is wrong.

**The Contrast Rule.** Text holds 4.5:1 on the surface it actually sits on, tints included; icons and focus rings hold 3:1. Never fade text with an opacity (`text-muted-foreground/70`): step down to dim, which is as quiet as a word may be. Disabled controls are the one exception.

**The Tint Rule.** A tint may never carry its surface past the surface above it in the ramp. Neutral treatments use `--surface-tint-scale` and `--surface-line-scale` through the `surface-mix-*` and `surface-hairline-*` utilities. Dark Ink uses 1% for both; Paper uses 0.4% for fills and 0.8% for borders. The workspace gutter takes no tint: it is the ground the sheet lies on.

## 3. Typography

**Body Font:** Geist Variable (with sans-serif fallback)
**Label/Mono Font:** Geist Mono Variable (with ui-monospace, Menlo fallback)

**Character:** One engineering-grade sans for everything, its mono sibling for machine voice: labels, timers, terminals. No display font; hierarchy comes from weight, tone and case before size.

### Roles
Pick a role by what the text is, not by the size you want. Each is a class.

| Role | Size | Compact | For |
|---|---|---|---|
| `type-badge` | 10px | 10px | a count inside a small pill. Never a word |
| `type-micro` | 11px | 11px | section labels, IDs, times. The smallest text anyone reads |
| `type-secondary` | 12px | 11px | sub-lines, metadata, hints |
| `type-primary` | 13px | 12.5px | row titles, buttons, fields, menus |
| `type-reading` | 15px | 14px | prose set for reading, dialog titles |
| `type-title` | 17px | 16px | the one title of a column |
| `type-subject` | 22px | 22px | the name of the record a page is about. One per page |

Weights are 400, 500 and 600. Hierarchy between neighbouring sizes needs a second axis, weight or ink, because 12 against 13 is not a hierarchy on its own.

- **Section labels** (`label-mono`): micro, mono, uppercase, 0.12em tracking, in label ink.
- **Timers and counters** (`mono-timer`): mono with `tabular-nums`, so digits never shift width as they tick.

**Exceptions below 11px**, each named in `src/app/type-floor.test.ts`: the quota popover (`.hp-*`, `.health-popover*`), the timing waterfall (`.waterfall-*`) and the dock count. They are waiting for the task that owns them; do not add more.

### Named Rules
**The Machine Voice Rule.** Anything the system says about itself (labels, timers, counts, IDs, terminal) is Geist Mono. Anything addressed to the human is Geist Sans. Do not mix voices within one element.

**The Reading Tier (POD-407).** Settings and Usage are visited, read and left, so their content sits one step up: 18px page title, 15px section heading, 13.5px/500 row label, 13px prose on a 62ch measure, 12px supporting text. The sheet's own header and the command bar behind it stay on the shell's sizes.

**The transcript.** Public process narration is 14.5px/23px. The final answer is 15px/25px. Both share one 74-character column.

**The readout: 24px/600 mono tabular in strong ink (POD-596).** The answer a surface exists to give, such as the Usage sheet's cost. One figure per surface, unboxed. The moment a second number takes it they become a metric-card grid.

**The subject (POD-591, POD-635).** On the task page the ladder is 22px title, 15px/600 authored section heading, 14.5px/1.6 prose, 11px mono label. Only the title takes the subject step.

## 4. Elevation

**One large elevation, spent on the stage.** The window separates by tonal tier and hairline seam; where depth exists it goes inward. The stage sheet, a 12px-radius card in its own gutter, is the one resting surface that floats. The selected work row and the active tab carry a small near shadow so the selection reads as lifted; nothing else at rest casts one. Beyond that, only transient overlays lift, and they lift because they will disappear.

**The frame lifts (POD-725, POD-737).** Both themes step up from their ground, and the stage is the brightest large surface in each. The order is in §2, Surfaces.

### Shadow Vocabulary
- **Sheet** (`--shadow-sheet`): The stage, and nothing else. Three layers — a 1px contact ring, a `0 2px 4px` near shadow that gives the edge weight, and `0 20px 44px -20px` of long cast that puts air under it. Built on `--carve-drop` and `--carve-sheet-far`, so it blackens on ink and warms on paper.
- **Popover** (`--shadow-popover`, `0 14px 34px var(--carve-popover-far), 0 2px 8px var(--carve-popover-near)`): Menus, drag ghosts, toasts: the transient tier.
- **Inset carve** (`--carve-engraved` as `inset 0 3px 7–8px -2px` plus a 1px lit bottom edge): The operator's prompt and the standby panel — a field that has to read as pressed INTO its surface. This is what survives of the engraved idiom: an ink for wells, not a groove around columns.
- **The wells** (`--well-floor` / `-lip` / `-rim` / `-lit`, and the `--well-cell-*` inversion): The command bar's instrument container carries their own bevel contract — see §5, The Well.

- **Hairlines are borders.** Draw a 1px line with `border`, not with a spread shadow.

### Spacing, size and shape
- **Space** (`--space-2` to `--space-32`): 2, 4, 6, 8, 12, 16, 24, 32. In classes, `0.5`, `1`, `1.5`, `2`, `3`, `4`, `6`, `8`.
- **Control height** (`--control-sm`, `-md`, `-lg`): 24, 28, 32. Nothing clickable is shorter than 24.
- **Radius**, the same in both themes: `rounded-sm` 4px for marks, keycaps and checkboxes; `rounded-md` 6px for controls; `rounded-lg` 8px for rows, menus and wells; `rounded-xl` 12px for cards, dialogs and the stage; `rounded-full` for pills and dots. A shape nested in another takes a smaller step.

### Layers
Anything that leaves its own box takes one of these: `--layer-card` 30, `--layer-sheet` 40, `--layer-popover` 50 (dialogs too), `--layer-menu` 60, `--layer-tip` 70, `--layer-lightbox` 80, `--layer-toast` 90, `--layer-system` 100. In a class, `z-(--layer-menu)`. Inside a component, small local numbers are fine.

### Named Rules
**The Carved Rule (amended, POD-725).** If a resting surface needs to look different from its neighbor, change its tone or draw a hairline; it may not lift. The stage sheet reads as elevated because almost nothing else does, so do not add another resting shadow. Drop shadows are otherwise for things that will disappear.

**Carving in light (Paper, POD-725).** The rule holds; the material changes. Three things follow from a light ground:
- **The carve ink is the theme's, never black.** Black at 0.85 on paper reads as dirt, not depth. Themes override `--carve-engraved` / `--carve-drop` / `--carve-popover-*` in their own ink; the shadow *geometry* stays shared. Paper carves in `#1d1c19` at **7%** (engraved) and **10%** (drop) — every alpha is the one ink, exactly.
- **Carve lightly, because tone already groups.** Paper tiers its chrome by tone in steps of about one L-point, so tone groups, the hairline cuts, and the groove is an edge rather than a shadow.
- **The floating inks are the exception to carving lightly.** A popover and the stage sheet are the only things genuinely above the page, and on paper a cast must be deep enough to be a shadow rather than a smudge: `--carve-popover-far` is 30%, four times the engraved ink.

A *field* of white cards floating on grey is still refused. Paper floats one card, once, over the work.

## 5. Components

Refined and restrained: quiet borders, subtle states, nothing decorative. Every control is compact (32px default height) and instrument-precise.

### The shared set
Use these from `src/components/ui` before writing markup. `harness/controls.html` draws each one in every state ([how to open it](harness/README.md)).

| You need | Use |
|---|---|
| An action | `Button`; `IconButton` when it is only an icon (its `label` is required) |
| A name or reason on hover | `Hint`, not `title`. Pass `disabled` to explain a disabled control |
| A shortcut | `Shortcut keys="mod+k"`; `Kbd` for one key |
| One of a few, all visible | `SegmentedControl`; `Tabs` to switch panels; `RadioGroup` when each needs a sentence; past about five, `Select` |
| A menu | `DropdownMenu`; on right-click, `ContextMenu` around the same rows |
| A row that opens something | `ListRow`; in Settings, `EntityRow` |
| A count, a kind, a state | `Badge`; `StatusWord` for a state in running text |
| Nothing here, waiting, failed | `EmptyState`, `LoadingState`, `ErrorState`; `InlineError` beside the thing that failed |
| A message that stays while true | `Notice` (`info`, `offline`, `warning`, `error`). For passing news, a toast |
| A question before something destructive | `useConfirm`, never `window.confirm` |

The smallest click area is 24px, even when the mark is smaller.

### Buttons
- **Shape:** 6px corners (`rounded-md`); 32px tall by default, 28px `sm`, 24px `xs`, with matching icon squares. Text is `type-primary`, `type-secondary` at `xs`.
- **Primary:** Bisque fill, darkest ink, 500 weight, a 1px rim; hover dims the fill to 80%.
- **Hover / Press:** State changes take `--motion-state` (150ms); a press darkens and moves down 1px in `--motion-press` (100ms).
- **Hover on white:** nothing is lighter than white, so rows, ghost buttons and menu items hover with `bg-wash` and hold with `bg-wash-strong`, a share of the text color that shows on every surface in both themes.
- **Pending:** the `pending` prop locks the button, keeps its width and shows a `Spinner`.
- **Outline / Secondary / Ghost:** Outline uses the strong border over the chip fill; secondary mixes 5% foreground into its surface on hover; ghost only gains a wash. Destructive is a 10–20% red tint with red text — never a solid red slab.

### Focus
**One indicator: `outline: var(--focus-ring)`, 2px solid `--ring`, 2px outside the control.** Buttons, switches, checkboxes and anything marked `data-pressable` have it already. Never write `outline-none` on a control without drawing the ring some other way. Fields are the exception: the caret already says where you are, so they take a solid ring-colored border and a soft 3px halo.

An action that appears on hover must also appear when the keyboard reaches it. Mark it `data-hover-reveal`, or use `group-focus-within:opacity-100`.

### Chips
- **Style:** Header machine/quota chips are borderless, transparent, micro text in Muted or Dim ink with a 6px gap to their meter or dot.
- **Meters:** 34×3.5px rounded bars on the secondary surface — data, not decoration.

### Cards / Containers
- **Corner Style:** Cards 12px; rows, wells and the composer 8px. ID squares scale with their size.
- **Background:** `--card` on the ground; `--chip` when raised (chip buttons).
- **Shadow Strategy:** None at rest (see The Carved Rule). A field that must read as pressed in takes the `--carve-engraved` inset; it never lifts instead.
- **Border:** 1px `--border`; `--border-strong` for chip borders and the idle composer.
- **Internal Padding:** Rows pad 8 to 12px horizontally; sections sit 12px apart.

### Inputs / Fields
- **Style:** The `Input` component: 32px tall, 6px radius, 1px input border, `type-primary` text (16px on phones, so iOS does not zoom). The `.input` class is the same look for a bare element.
- **Focus:** Solid ring-colored border with a 3px halo at 50%.
- **Error / Disabled:** Invalid controls get a destructive border and a red halo; disabled drops to 50% opacity and loses pointer events.

### Switches, checkboxes, radios
On is ink (`--text-strong`), not bisque: a setting that is on asks nothing of anyone. Off is an outline.

### Menus
Arrow keys, Home, End and typing move; Right and Left open and close a submenu; Escape closes and gives focus back. A row that cannot run stays, disabled, with the reason in `description`. A right-click menu closes when the row it hangs from scrolls away.

### Native controls
Selects, date fields, radios and scrollbars follow the theme through `color-scheme`, which each theme block sets. Embedded pages opt out (`iframe { color-scheme: normal }`).

### Keycaps
`Shortcut` writes ⌘ on Apple hardware and Ctrl elsewhere, and `IconButton` announces the same keys. Put a shortcut in a hint or at the end of a menu row, not in the control's own label. Some features still style `<kbd>` themselves; replace those when you touch them.

### Navigation
- **Shell:** A 48px command bar over independently folding columns: sidebar | flight deck | stage | dock | rail, closed by a 28px status strip. Every section is resizable. **The agent pane keeps 480px:** the flight deck narrows and then folds to its strip first, then the dock and the sidebar narrow, and nothing covers the pane except a deck you open from its strip (`app/work-columns.ts`). The sidebar is persistent chrome and stays mounted in every mode; the flight deck, dock and rail are workspace instruments and go with it.
- **Tabs:** Native-pane tabs carry a 7×7px neutral square (2.5px radius) and, when active, a neutral selection border.
- **States:** Hover on chrome cells = accent wash + Strong ink; selection = neutral tint at its prescribed percentage.
- **One datum:** every column header is `--section-bar-h` (36px), so a single seam runs edge to edge across the sidebar, flight deck and dock headers. The tab strip is its own height, `--tab-strip-h` (42px). A column needing more room takes a second row below the datum, never a taller first row.
- **Two bands, ever:** the 48px command bar and at most one 40px contextual strip. Anything else belongs inside a column, not spanning the window. Content regions carry no page title — the mode tab already said where you are.

### The Command Bar (signature)
**Four zones, left to right. The zones are fixed; only the third changes.**

```
mark │ mode tabs │ ─ │ mode-contextual slot │ ⇠gap⇢ │ instrument well │ utilities
```

1. **Mode tabs.** Work, Tasks, Workflows, Automations: a glyph and a 12.5px label in a bare 28px pill, 4px apart. The active one is filled with Strong ink; the rest are Muted, because an inactive mode is a destination and Dim reads as disabled. **No accent or counters anywhere in the switcher:** attention belongs in the destination that owns it.
2. **The dynamic centre** (`ToolbarSlot`). Belongs to the active mode, filled by portal from the view that owns the state. **A control earns it only when its scope is the whole mode AND no column already owns it.** Work renders nothing here — starting an agent belongs to the sidebar's spawn row, adding a session to the tab strip's `+`, splitting to the glyph beside it, and branch state to `GitStamp`'s four densities — and an empty centre is evidence the workspace is well organised, not an omission. Tasks fills it with search / Flatten / Filter / Display / New Task, which is why it no longer needs bars of its own.
3. **What needs you.** "3 need you" with its key (⌘J, or Alt+J off the Mac): the one gold thing on the bar. It goes to the one waiting longest, on every screen, and is not drawn at zero. It sits after the elastic gap, so it comes and goes without moving a control. The bell beside it counts unread notices only, in ink.
4. **The instrument well.** Host and quota in ONE well divided by hairlines, never loose readouts on the bar: one object with internal structure reads as an instrument, five evenly-spaced numbers read as a website's account row. Always visible, in every mode. At the default density a machine shows one named meter (memory, until load or disk is worse) and the plans are headed "Limits"; Compact shows all three.
5. **Utilities.** The notices tray, Usage and Settings as 28px icon cells at the far right, followed by the native window controls on Windows and Linux.

**Surface:** `--bar`, one step above the ground in both themes. **Rhythm:** one 18px gap between every zone. The only seam is the one before the contextual slot, and it hides when the slot is empty. The well is 30px; everything else on the bar is 28px.

**The Well (signature).** The instruments share one object: 30px, 2px inset, carved into the bar and divided by hairlines. A well says "these are one instrument", which is true of the meters and false of the modes, so the modes have none (POD-725). Its floor sits a hair below the bar on both grounds, with a dark lip along the top and a lit one along the bottom; a raised cell inverts that bevel. Never ring a well all the way round.

**Narrow behaviour:** the bar gives up words before it gives up data, and data before controls. In order: tool labels at 1400px; the ⌘J keycap at 1280px; the Limits label at 1180px; the hostname at 1100px; the numbers on *quiet* pools at 1024px; mode labels, the MEM mark and the words of "need you" at 940px, tooltips carrying the names. A number that crossed a threshold is never shed, and no control is ever removed. Nothing is ever clipped — the well truncates the hostname, not the percentages.

### The Sheet Tier
Utilities are visited and left, so they open as a **bounded inset sheet over a held shell** (≤1180px, centred, gapped from the command bar and status strip), never as a route that replaces the window. The chrome stays *visible* around and behind them and deliberately not *operable* — the sheet is `aria-modal` and the backdrop closes it, so the utility owns focus until it closes. Esc, the backdrop and the ✕ all close, returning to the mode you came from — and the keyboard route is stated on the ✕'s own tooltip rather than as a free-standing keycap, because two ways to say "close" in one corner is one too many. A utility sheet lifts because it will disappear, which is what The Carved Rule reserves drop shadows for. Inside, panes fill the sheet and the measure caps the *text*, never the pane.

**A sheet is sized by its content, in both axes — and the size is computed, not asserted.** Vertically, `app-sheet-fit` ends the sheet where its content ends (Usage: one screen of figures); a browsing surface like Settings earns the full height. Horizontally, a sheet asks for rail + seam + padding + form and no more — Settings resolves to 1141px, not the shared 1180, because nothing in it can reach past its form column and the difference was a dead column. Write that as a `calc()` over the parts (`--settings-rail-w`, `--settings-pane-pad`, `--settings-form-w`), never as one number with the arithmetic in a comment: the parts move — POD-407's type change moved every one of them — and a comment does not. A frame wider or taller than anything that can fill it is the "content stopped halfway" tell moved inside the sheet.

**Settings has 17 pages in two rail groups**, defined in `features/settings/page-definitions.ts`. Personal: Agents, Credentials, Memory, Skills & profiles, Saved prompts, Notifications, Appearance, Account. Workspace: Machines, Projects, MCP & plugins, Members, Access, Audit log, Privacy, Updates, Labs. Members see only the pages they may use; unavailable admin pages are absent. Search is always available across visible pages.

**A sheet's panes carry no repeated group banner.** Grouping in the rail states where a destination belongs, once. A sentence about that class re-rendered at the top of every tab on the surface is not a caption — at eight identical repeats the eye learns to skip the top of the pane, which is exactly where the tab's own heading lives. What a *single* surface genuinely has to promise belongs to that section's hint, beside the rows it is about.

**One layer, ever.** A sub-flow inside a sheet — adding a machine, writing a secret, signing an account in — **takes over the sheet's own body and offers a way back**. It never opens a second modal over the first. Dialog-on-dialog is the modal tier's characteristic failure: two backdrops, two Escape owners, and competing places to save or cancel.

**Entity lists share one layout.** Machines, projects, members, devices, sign-ins and keys use `EntityRow` inside a grouped `Section list`, with one outline around the list and a separator between rows. Row actions and the stretched button that opens details remain separate controls.

**Settings save on change, with Undo.** Each control commits its own value immediately and shows a “Saved · Undo” toast. Text and number fields keep typing local and commit on Enter or blur; bounds apply on commit. A refused write restores the saved value and explains why on its row. There is no page-wide Save bar. Esc, the backdrop and the ✕ close without a dirty guard. Credentials and multi-step setup flows keep an explicit Save inside their own takeover. Risky actions confirm inline under their row, with a password only when the viewer has one and an acknowledgement only when needed; they never open a second dialog.

### The Status Strip
28px, `--bar`, mono at label scale. Closes the frame at the bottom: a page ends by scrolling off into nothing, a window closes. It carries only what is window-scoped and unstated elsewhere — how many agents are computing, which task the window is pointed at, and link health while it is degraded. **Not branch or commit state:** `GitStamp` owns that in four densities and its rule is that one git fact is never restated in two places.

### Task identity

Tasks use identifiers, titles, hierarchy, and semantic status indicators. Task surfaces follow the theme, with no task color selection or inheritance.

### Agent State Grammar (signature)
The working mark (an eight-dot braille cell, lit by a travelling wave) plus a counting mono timer are the canonical perpetual motion, running only while an agent computes. Phase changes are single one-shot morphs (`--motion-structure`), then total stillness. Live activity reads calm blue (#6f9dff on dark, #2a62f0 on paper); red is reserved for alerts and destructive actions (POD-166 R10). No new pulses, glows or breathing rings.

**Loading is not computing.** `Spinner` is for anything that is not an agent at work: a request, a save, a page. It inherits the text color and stops under reduced motion. Do not write `animate-spin`. The wordmark takes one pass of light when Podium starts and then stands still. Nothing else loops while something loads: no pulsing dot, no sliding bar, no shimmer. A bar without a number is a Spinner.

**The predicate, not the device (POD-516 R3).** What licenses perpetual motion is not *being the working mark* — it is being driven by "an agent is computing right now". A surface may render that same fact as its own texture provided it gates on the identical predicate the mark gates on, and provided it is the texture of the thing the fact is about rather than a second signal beside it. The worklist row's progress meter is the sanctioned instance: its running segment sweeps (1.6s ease-in-out) only while a session on that row is actually working, so a parked `in_progress` task and a stopped fleet both leave the row completely still. Anything whose motion would outlive the computing it depicts is still forbidden.

**One mark, every surface (POD-1252).** The mark is the braille cell the status strip used to SPIN, held still and lit in a travelling wave instead: eight dots in two columns of four, one CSS animation with eight staggered delays walking the light down the cell over 1.5s. It does not rotate and it does not pulse; there is no frame you could point at as the beat, which is what separates it from every progress affordance in the app and is why it survives being watched for a minute at the end of a feed — the one surface a reader stares at while nothing else moves. That property is also why it is the mark for an agent at work: before this the tail and its tab breathed while rows and badges stepped through a ten-frame glyph, which was two shapes for one fact, and the stepped glyph read at the tail as a terminal artefact rather than as the system thinking. The cell scales with the surface — 10px in a corner badge, 12–13px in sidebar and menu rows, 15px on a tab, 22px at the tail — and always paints the reserved working blue, retinted per theme through `--motion-working` (a caller may override it with `--mark-color`, as the dark badge does). It is licensed by the same predicate as everything else here: it renders only while the session is computing, or while a message the operator just sent is in transport to it. Pure CSS on eight nodes, so there is no canvas, no rAF loop and nothing to unmount; under reduced motion the wave stops and the cell rests fully lit.

**Three durations, one curve.** `--motion-press` 100ms answers a finger, `--motion-state` 150ms changes a color or an icon, `--motion-structure` 220ms opens or closes space. All use `--motion-ease-out`, `cubic-bezier(.22, 1, .36, 1)`. A bare `transition-*` utility already takes 150ms and that curve. Motion a script drives reads the same numbers from `lib/motion/tokens.ts`. Something leaves faster than it arrives: one step down.

**A mark that points something out stands still.** A search result in Settings, the origin of a spin-off, a session revealed in the waterfall: the mark appears at once, stays for `--motion-hold` (1400ms), then goes. It is a hold, not a movement, so Reduce Motion keeps it.

**Reduce Motion is one switch.** Under `prefers-reduced-motion` the three durations become 0.01ms in `index.css`, so everything timed by a token lands on its last frame. Two things still need care: a loop needs its own rule, and the state WITHOUT the animation must be the final one. Write the keyframe `from` only and let the element rest where it ends; an element that rests in its first frame stays there for whoever turned motion off.

**What moves, and with what.** Use these before writing a transition of your own:

- `popup-motion` on a panel that opens from a button: it grows out of the button and leaves faster than it came. Menus, dialogs and tooltips in `components/ui` already move.
- `FoldSpace` (`lib/motion`) around something that arrives and is dealt with, such as an offer, an approval or the ask on a task. The content is there and usable from the first frame; the room around it opens and closes.
- `useCardMotion` on the board: a card comes from the column it left, or from the hand that dropped it, and its neighbours close up. A changed filter or order is a new list and does not move.
- The command palette opens like a dialog but goes at once: it is closed by a choice, and the choice is what should be seen.

**Structural motion is not state motion.** Space opening and closing — a session row joining a task, a branch folding, a reserved seat appearing, a strip growing as work leaves Proposed — is a one-shot transition of layout (`--motion-structure`), not a status signal, and does not spend the stillness budget. It must be latched so a freshly mounted list never replays it on first paint, and gated on `prefers-reduced-motion`.

## 6. Do's and Don'ts

### Do:
- **Do** use bisque only where action or attention is being asked (The Signal Rule).
- **Do** take every size, radius, color, layer and duration from a token. If none fits, the scale is the thing to discuss.
- **Do** put machine voice (labels, timers, IDs, counts) in Geist Mono with `tabular-nums` where digits tick.
- **Do** separate surfaces by tonal tier and hairline seam, and carve inward when a field must read as pressed in; reserve drop shadows for the stage and for what will disappear.
- **Do** honor `prefers-reduced-motion`: phase transitions already gate on it; new motion must too.
- **Do** cap the transcript's measure on the COLUMN, not on anything inside it (POD-993, amending POD-747). POD-747 removed two nested caps and was right about the defect: caps on the row and on the prose produced three different right edges inside one pane, with the composer and the tail running full width underneath them. The pane itself now establishes one 74-character reading measure through the scroller's inline padding (`max(32px, (100% - var(--chat-reading-measure))/2)`): every voice obeys it because nothing inside sets a width, and narrower panes collapse to the same flat gutter.
- **Do** keep the agent's public process narration visible and in flow. Intermediate assistant commentary and its tool activity form one quiet ruled region labelled `Process`; they are not hidden reasoning, are not a card, and do not fold by default. The final answer leaves that region and becomes the reading document at 15px/25px with stronger paragraph and heading rhythm.

### Don't:
- **Don't** build SaaS dashboard clichés: metric-card grids, gradient accents, or marketing gloss inside the product.
- **Don't** drift toward the AI-chat startup look: new sparkle icons, purple gradients, mascot energy, or a field of alternating bubbles. **Amended by POD-993:** the OPERATOR's turn in a transcript is a right-aligned card at a measure, because side is the cheapest possible statement of who spoke and it costs no colour, no label and no vertical space. The exception is one-sided and stays that way — the agent keeps the full column and the flat ground, and only the human's turn is a surface: the theme's one-step-off-the-sheet ground, a hairline rim, and a single lit pixel along its top edge, which is the same one resting elevation every other surface in this window is built from. The corner that points at the speaker is the one that is not round. Two columns of bubbles would halve the measure of the thing the reader actually came to read, which is the defect the original rule was aimed at.
- **Don't** ship enterprise-DevOps-console sprawl: cluttered toolbars, inconsistent panels, Jenkins/Grafana utilitarianism.
- **Don't** let it feel like Electron-app blandness — a website in a frame; the shell is an instrument with native manners (real pointer cursors, no text selection on chrome, safe-area aware).
- **Don't** add perpetual motion that is not gated on the working mark's own predicate; stillness is the "needs you" signal and must stay legible.
- **Don't** use white text on bisque, and don't write with a fill token (`color: var(--primary)`, `var(--destructive)`): use its ink.
- **Don't** put words in `--text-faint` or fade them with an opacity.
- **Don't** re-hue the neutrals. The dark chassis is neutral ink and the light one is warm stone; color carries semantic signals.
- **Don't** add another resting shadow. The stage sheet reads as elevated only while almost nothing else does.

## 7. Moving old values to tokens

The shared controls and base styles use the tokens. Feature styles still hold about 1,100 older values, listed per file in `scripts/web-style-tokens-baseline.json`. When you work on a screen, move its values, then run `bun scripts/check-web-style-tokens.ts --update` to lower the count. It can only go down.

| Old | New |
|---|---|
| `font-size` 8 to 10.5px, words | `type-micro`, `var(--shell-type-micro)` |
| `font-size` 8 to 10.5px, a count in a pill | `type-badge` |
| 11 to 11.5px | `type-micro` for labels and IDs, `type-secondary` for sentences |
| 12px, `text-xs` | `type-secondary` |
| 12.5 to 14px, `text-sm` | `type-primary` |
| 14.5 to 16px, `text-base` | `type-reading` |
| 17 to 18px, `text-lg` | `type-title` |
| 20 to 24px | `type-subject`, if it names the page's record |
| Radius 2 to 5px | `rounded-sm`; a full round for dots and bars |
| Radius 5.5 to 7px | `rounded-md` for controls, `rounded-lg` for rows |
| Radius 7.5 to 10px, `--radius-row`, `-composer`, `-tray` | `rounded-lg` |
| Radius 11px and up, `rounded-2xl` to `4xl` | `rounded-xl`; `rounded-full` for a pill |
| `color: var(--text-faint)` on words | `var(--text-dim)` |
| `text-muted-foreground/40` to `/70` | `text-text-dim`; icons, `text-text-faint` |
| `color: var(--primary)` | `var(--attention)` |
| `color: var(--destructive)`, `--success`, `--info` | the same name with `-ink` |
| `red-*`, `rose-*` | `destructive` |
| `amber-*`, `yellow-*`, `orange-*` | `attention` if it waits on you, `warning` if it is a caution |
| `blue-*`, `sky-*`, `green-*`, `emerald-*` | `live` if running, `success` if done, otherwise `info` |
| `fuchsia-*`, `violet-*`, `purple-*` for proposals | `proposal` |
| `hover:text-white`, `text-white` on a neutral surface | `text-text-strong` |
| `z-index` 30 to 49 that leaves its box | `--layer-card`, `--layer-sheet` |
| `z-50` | `--layer-popover`; a menu or select, `--layer-menu`; a tooltip, `--layer-tip` |
| `z-index` 60 and up | the layer named for what it is |
| 80 to 120ms | `--motion-press` |
| 130 to 180ms | `--motion-state` |
| 190 to 300ms | `--motion-structure` |
| `ease`, `ease-in-out`, other curves | `--motion-ease-out` |
| Spacing 3, 5, 7, 10, 14, 18, 20px | the nearest step: 4, 6, 8, 12, 16, 16, 24 (not checked by the script) |
| `box-shadow: 0 0 0 1px` | `border` |
| Any other floating shadow | `--shadow-popover` |
| `outline-none` on a control | remove it |
