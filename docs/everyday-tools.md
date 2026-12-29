# Everyday tools in a task

Short descriptions of tools you meet while agents work: saved prompts, secrets, agent choice,
changing the agent, the context gauge, a used-up plan, tasks that change the same files, conflicts,
file undo, app previews, test results, pull requests, drawing on images and away mode.

Related pages: [Project commands](project-commands.md) covers setup, run, test and teardown;
[Live previews](live-previews.md) covers seeing a task's app inside Podium;
[Agent rules](project-rules.md) covers `AGENTS.md`, `CLAUDE.md` and rules from your corrections;
[Agents and credentials](agents-and-credentials.md) covers installing agents and signing them in;
[MCP servers and plugins](agent-tools.md) and [Skills](skills.md) cover what agents start with.

## Saved prompts and the `/` menu

Type `/` in a chat to find the agent's own commands and skills, and your saved prompts. Choosing a
prompt puts its text in the box for you to edit. Nothing is sent.

Make prompts under Settings → **Saved prompts**. A prompt is either yours alone, offered in every
chat, or shared with a project: every member then sees it and can change it.

- Write `{{name}}` where something changes each time. After you insert the prompt, Tab goes from one
  such place to the next.
- If somebody saves a shared prompt while you edit it, your text is not lost: the editor shows both.
- When the machine is slow to list the agent's commands, the menu opens after about a second with
  the prompts and says that commands are still loading.

On the phone, saved prompts are in the chat box too.

## Giving an agent a secret

Type `/secret` in a session's chat box or the New task box to hand over a password, token or key. The
agent gets a private file on its machine, and the message only says where it is:
[Chat secrets](chat-secrets.md).

## Which agent a task starts with

Settings → Agents → **Agent choice** picks an agent profile for a task that names no agent.

1. Rules by label, type, project or title words. The first that fits decides.
2. Rules in your own words, such as "small copy changes". They are read only when no rule above
   fits, and your background model compares the task with them. If it is not set up, not sure, or
   takes over 10 seconds, your default agent starts.

An agent chosen on the task, or a profile from its parent task, always wins. The rules are personal.
You can describe a task on the page and see which rule fits; nothing starts. An open session shows
which rule chose its agent.

## Changing the agent or model in a conversation

The message box shows the agent, model and effort. On the phone, tap the model's name. If the running
agent can change its model by itself, a new model applies at once. Any other pick changes nothing yet: a line
above the box says where your **next message** goes, with **Undo**.

- **Another model of the same agent:** the agent restarts and keeps the conversation.
- **Another agent:** it goes on in the same folder and on the same task, and the agent before it stops.
  It gets the latest messages as context, not the full conversation. The chat stays one thread, with a
  line where the other agent took over. It must be installed on the session's machine.

A switch never cuts a turn: it waits for the turn to end, and you can cancel it until it starts. If it
cannot be made, your text stays in the box with the reason. Only the person whose session it is can
change its agent.

## How full the context is

The ring in the message box, on the web and in the desktop app, shows how much of the agent's context
is used, and turns amber at 80%. Open it for the details. **Compact context** asks the agent to
summarize the conversation and free up space. It is there for a running session whose agent supports it, once
the turn is over.

## When a plan is used up

A session whose plan is used up shows a card with the ways on that this machine has:

- **Continue here on** another account or key of the same agent;
- **New session with** another agent. The old session is stopped first. The new one works in the
  same folder and starts from a summary of the latest messages, not the full conversation;
- **Continue here after the reset**: Podium sends one "continue" then.

Podium never changes the account or the agent by itself. A Claude Code session waits for the reset
without being asked; **Cancel** on the card stops that. A wait does not move with a workspace that
is moved to another server: the card is shown again there.

## Tasks that change the same files

A task's page lists other active tasks that change the same files, under **Same files in other
tasks**, before either one lands. "Would conflict" means git tried the two branches and found a
conflict. "Conflicts not checked" means it could not, for example because the work is on another
machine. Files not committed yet are listed, but only committed work can be tried. The entry goes away by itself when the
overlap does.

## When a rebase stops on a conflict

The task keeps the stopped rebase and names the files. **Resolve with agent** gives the task's agent
the files, the commits of both sides and the briefs of both tasks. It is told to:

- keep what both tasks set out to do, and never skip a commit or drop a side;
- stop and report the choices when both cannot stand;
- not merge and not push. You start the rebase or merge again when it is done.

These are instructions to the agent, not limits Podium enforces: read its report and the diff.

The task then says how it ended, as git reports it and not as the agent tells it: the conflict was
resolved, the rebase was aborted, or the agent ended its turn with the rebase still stopped.

## Undoing file changes

Podium saves a task's files at the start and end of each agent turn. To see these checkpoints on the
web, press **Show checkpoints** on the task's page, or choose **Checkpoints…** in a session's menu.
Open one to see what differs from now, then restore one file or all of them. The phone does not show
checkpoints.

- Only files go back, not the conversation. Agents in the folder are told which files changed.
- The files as they are now are saved first, so **Undo** brings them back.
- Files ignored by git, and new files over 10 MB, are not saved and stay as they are.
- Restoring all files is refused while an agent works there, and in the project's main folder.

How checkpoints are stored: [agents/checkpoints.md](agents/checkpoints.md).

## Seeing the app and the test results

- **App preview**, under the **+** of the panel bar or in the phone's menu, runs the project's app and
  shows it next to the chat: [Live previews](live-previews.md).
- **Comment**, above the previewed app, asks for a change to one part of it: click the part, write what
  should change, and send it to the task's agent with a picture of that part. The app closes while you
  write and loads again after that:
  [Comment on a part of the app](live-previews.md#comment-on-a-part-of-the-app).
- **Run tests** on the task's page runs the project's test command and shows what Podium saw, not what
  an agent said. After a later change it says that the code has changed since the run:
  [Project commands](project-commands.md#tests).

Running the app and the tests needs the project's commands in `.podium/project.json`, approved by you.

On a phone or another computer, previews need a one-time setup on the server by an administrator:

- [A preview domain](live-previews.md#previews-on-other-devices) is the safer way. Use it if you can.
- [A second port](live-previews.md#a-second-port) needs no extra domain. There you can preview only
  the worktrees of your own tasks, one app at a time, and iPhone, iPad and Safari show previews only
  while the server has one person. `podium setup` lists the risks before it turns the port on.

## The task's pull request

For a project on GitHub, the task's page creates and shows its pull request. Failing checks and review
comments can go to the agent from there, and **Auto-fix failing checks** sends failing checks by itself:
[GitHub in a project](github.md).

## Drawing on an image

Open an image from a chat, a task or a file and choose **Draw**. Mark it with a pen, arrows, boxes,
circles or text, and add the result to the chat. The original image is not changed.

## While you are away

Away mode accepts the recommended option of prompts and offers in your sessions, and starts an
overseer agent that keeps idle sessions working and decides on merges and other steps that are hard to
undo. Payments and sign-ins wait for you. It is off until you turn it on, and uses tokens while it is
on: [Away mode](away-mode.md).
