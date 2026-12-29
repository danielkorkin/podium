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

| Agent | In a chat | At the start of a terminal session |
| --- | --- | --- |
| Claude Code | yes | yes |
| Codex | yes | no: Codex has no launch flag for it |
| OpenCode | yes | yes |
| Grok | yes | yes |
| Cursor | no | yes |
| Antigravity | no | yes |
| Pi | no plan mode | no plan mode |

In a terminal session you approve the plan in the agent's own screen, and change the mode there
too. **Plan, then build** in a terminal still starts in plan mode, but the agent asks in its own
screen.

Claude Code says when its plan is ready. Codex marks its plan as one. For OpenCode and Grok, Podium
takes the answer that ends a planning turn as the plan, unless it is short or ends in a question.
