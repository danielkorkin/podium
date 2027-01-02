# Plan mode

In plan mode an agent reads the code and writes a plan, and changes nothing until the plan is
accepted. Podium uses each agent's own plan mode, so what it may do while planning is decided by
the agent's own program, not by Podium.

## Choosing it

The menu is in the message box of a chat and in the New task box:

| Choice | What happens |
| --- | --- |
| **Build** | The agent works right away. |
| **Plan first** | The agent plans, then waits for you to approve. |
| **Plan, then build** | The agent plans, then builds without asking you. |

From the command line, `podium issue create --title "…" --start --plan-mode review` starts a task
with **Plan first**, and `--plan-mode auto` with **Plan, then build**. It works only together with
`--start`.

In a running chat the choice applies from your next message. Once a plan is approved, plan mode
turns itself off.

## Approving a plan

The plan opens as a card above the message box.

- **Approve and build** starts the work, in the permission mode the session was started with.
- **Approve, accept all edits** also stops the agent asking before each edit. It is offered for
  Claude Code when the session would ask otherwise.
- **Request changes** sends your words back, and the agent plans again.

## What each agent supports

| Agent | In a chat | At the start of a terminal session | Approve a terminal's plan from Podium |
| --- | --- | --- | --- |
| Claude Code | yes | yes | yes |
| Codex | yes | no: Codex has no launch flag for it | yes, once you turn plan mode on in its screen |
| OpenCode | yes | yes | yes |
| Grok | yes | yes | no: approve in its screen |
| Cursor | no | yes | no: approve in its screen |
| Antigravity | no | yes | yes |
| Pi | no plan mode | no plan mode | no plan mode |

## In a terminal session

The plan opens as the same card, and Podium gives your answer to the agent's own screen for you.
You can still answer in the terminal: the card then closes. While the agent plans, its mode is
changed in its own screen.

- **Approve and build** never picks a mode that asks you less than the session was started with. If
  the agent's screen offers no such mode, the card stays open and says so.
- After Podium's service on that machine restarts, an approval starts the work in the mode that
  asks before edits.
- **Plan, then build** approves the plan by itself. If the agent does not take it, the card opens.

## The Overseer

The Overseer and other agents you allow can approve a plan or send it back, in a chat and in a
terminal alike. In [away mode](away-mode.md) the setting for plans decides whether they are
accepted, left to the Overseer or held for you. `podium interactions answer` does it from the
command line.

## How Podium knows there is a plan

Claude Code says when its plan is ready. Codex marks its plan as one. For OpenCode and Grok, and for
Antigravity in a terminal, Podium takes the answer that ends a planning turn as the plan, unless it
is short or ends in a question. A plan Antigravity writes to its plan file always counts.
