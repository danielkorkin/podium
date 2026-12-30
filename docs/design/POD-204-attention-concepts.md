# Attention and navigation: three concepts

**Pick A, the needs-you group.** It answers "who needs me, and for what" on every screen without a click, costs the least to build, and keeps today's layout. Take one idea from C with it: after you answer, Podium offers the next one.

Open `POD-204-attention-concepts.html` to try them. The bar on top switches concept, situation, width and theme. "An agent starts waiting" plays the moment itself.

## The three ideas

| | A. Needs-you group | B. Next-up bar | C. Needs-you queue |
|---|---|---|---|
| Where the list lives | Top of the sidebar | Top bar; the arrow opens the full list | Its own place in the sidebar; the list takes the middle column |
| Seen without a click | All of them, with reasons | The longest-waiting one, plus the count | The count; all of them once you are in the queue |
| Clicks to reach the longest-waiting agent | 1 | 1; 2 on the Tasks page | 1 in the queue, or 1 on "Needs you" |
| Answer without leaving your work | No | Yes, for questions and failures | No |
| After you answer | Stay, with "Next" above the message box | Same as A | The next one opens by itself |
| What Work opens on | The longest-waiting one, above the new-task box | The new-task box; the bar carries the signal | The queue, first one open |
| Folds first when space is short | Flight deck | Sidebar | Sidebar |
| Build size | Small to medium | Medium | Large |

⌘J goes to the next one who needs you in all three. It is not used in the web app or the desktop menu today. On Windows and Linux use Alt+J, because Ctrl+J is a line break in terminals.

## The same in all three

| Critique finding | What the mockups do |
|---|---|
| 1. Crushed agent pane | Never below 480 px, and never covered by Git. Widths are in the next table. |
| 3. Three places disagree | One list, longest wait first. The count, sidebar, flight deck, board, command palette and notices all read it. |
| 9. Finished work in the way | Finished tasks fold into one line per project. A blue dot means you have not seen them. Rows never re-sort. |
| 11. Task with no agent | Its description and one "Start an agent" button. |
| 12. Header and message box do not fit | When the pane is narrow, machine, account and permission mode move behind one button. Chat/CLI and the menu always show. |
| 16. Board hides active columns | Proposed, Backlog and Done are narrow strips. At 1100, Planning is too. |
| 21. Gold | Only the main button and "needs you". When nothing needs you there is no gold on screen. |

Also in all three:
- Permission and failed cards have a way forward: "Answer in terminal", "Try again", "Switch account".
- The flight deck opens by itself only for a task with several agents. Otherwise it is a thin strip.
- The sidebar's search field, Open/Snoozed/Closed tabs and Add repository footer shrink to two icons and one line.
- The Overseer row is reserved at the top of the sidebar. If the overseer can itself wait for you, it should add an entry to the same list.

Measured agent pane, in px:

| | Flight deck open | Flight deck and Git both open |
|---|---|---|
| A at 1440 / 1100 | 740 / 480 | 480 / 480 |
| B at 1440 / 1100 | 786 / 480 | 480 / 658 |
| C at 1440 / 1100 | 790 / 480 | 480 / 612 |

With both open at 1100, the flight deck becomes its strip. Clicking the strip slides the deck over the pane for a moment; Esc closes it.

## A. Needs-you group

**Changes.** A short group on top of the sidebar: reason icon, task, reason, what is asked, how long. The project row stays in place with a quiet mark. The top bar shows the count.

**When an agent starts waiting.** The group grows by one row at the bottom, with one gold wash. If your pointer is on the project list, the rows under it do not move; they shift down once you leave.

**Risks**
- With many waiting, the group pushes projects down. Show five, then "3 more". The mockup does not show this.
- A task appears twice, in the group and in its project. The muted project mark is there to soften this.
- At 1100 with Git open, the sidebar is 224 px and titles are cut short.

**Files**
- `apps/web/src/features/worklist/pool-sidebar.tsx`, `UnifiedIssueRow.tsx`, `work-folds.tsx`, `new-task-row.tsx`, `work-search.tsx`, `worklist-motion.tsx`
- `apps/web/src/app/TopBar.tsx`

## B. Next-up bar

**Changes.** The top bar names the longest-waiting agent and its question. The arrow opens the list, where questions and failures can be settled on the spot. The panel icons on the right edge move into the panel, behind one button.

**When an agent starts waiting.** From quiet, the bar unfolds. Otherwise only the count changes, because the longest-waiting one is still first.

**Risks**
- On the Tasks page the bar needs the space for search and filters, so it shrinks to a count. The signal is weakest there.
- Only one reason shows at a time.
- Answering from the list without the conversation in view invites hasty answers.
- It breaks the design guide's rule that the middle of the top bar belongs to the current page.
- Files, Shell and Messages take one more click when no panel is open.

**Files**
- `apps/web/src/app/TopBar.tsx`, `ToolbarSlot.tsx`, `RightRail.tsx`, `RightDock.tsx`
- `apps/web/src/features/chat/AskUserQuestionCard.tsx`, `PendingInteractionBar.tsx`, `OfferBar.tsx`, so their actions work outside the chat
- A folded sidebar in `pool-sidebar.tsx`, which does not exist today

## C. Needs-you queue

**Changes.** "Needs you" sits beside Overseer. Its list replaces the flight deck in the middle column and shows each question in full. When it is empty, it shows what is working and what finished today.

**When an agent starts waiting.** The count changes. An open queue gains a row at the bottom.

**Risks**
- Outside the queue you see only a count, not who or why. This is the weakest on the first goal.
- The middle column has two meanings.
- Opening the next one by itself can move you before you have read the result.
- It overlaps with the overseer page, which also lists what is held for you.

**Files**
- `apps/web/src/app/AppShell.tsx`, `FlightDeck.tsx`, `FoldedFlightDeckBar.tsx`, `Workspace.tsx`, `shell-state.ts`, `routes.tsx`
- A folded sidebar in `pool-sidebar.tsx`

## Shared work, whichever is chosen

- **The list:** the shared needs-you model being built in POD-222. No concept needs a second rule.
- **Pane width:** `apps/web/src/app/use-responsive-sidebars.ts`, `AppShell.tsx` and the `.workspace-sheet` rules. Today it knows only the window width; it must know the pane width.
- **Next key and palette group:** `AppShell.tsx`, `command-palette.ts`, `CommandPalette.tsx`, and the desktop menu in `apps/desktop/src-tauri/src/main.rs`.
- **Folded strip count:** `FoldedFlightDeckBar.tsx`.
- **Cards, header, message box:** `PendingInteractionBar.tsx`, `TranscriptTail.tsx`, `ChatComposer.tsx`, `SessionComposerControls.tsx`, `Workspace.tsx`.
- **Board and notices:** `IssuesView.tsx`, `NoticeTray.tsx`.

## Decisions needed

1. **Which concept?** Recommended: A, with "Next" after you answer.
2. **May the keyboard focus ring stay gold?** The current tokens make it gold, which is a third job for the colour. The mockups keep the tokens. Recommended: keep it, since it shows only during keyboard use.

## What was checked

- 84 combinations (3 concepts, 7 situations, 2 widths, 2 themes) in headless Chromium: pane at least 480 px, text at least 4.5:1 and 11 px, buttons at least 24 px, no overlap in the top bar. A run with planted contrast and text-size faults did report them.
- In each concept, by script: the next key, answering, palette search, folding the deck, arrow keys, and a row staying still under the pointer.
- Not checked: other browsers, the desktop window, a screen reader, reduced motion, and real people timing the two-second goal.
- Contents are invented. Buttons such as Settings, Files and Send back do nothing. Colours come from the POD-209 branch as it was on 29 December 2026.
