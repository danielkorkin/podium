# Everyday tools in a task

Short descriptions of tools you meet while agents work: saved prompts, agent choice, a used-up
plan, tasks that change the same files, conflicts, file undo and drawing on images.

Two related pages: [Project commands](project-commands.md) covers setup, run, test and teardown;
[Agent rules](project-rules.md) covers `AGENTS.md`, `CLAUDE.md` and rules from your corrections.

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

## Which agent a task starts with

Settings → Agents → **Agent choice** picks an agent profile for a task that names no agent.

1. Rules by label, type, project or title words. The first that fits decides.
2. Rules in your own words, such as "small copy changes". They are read only when no rule above
   fits, and your background model compares the task with them. If it is not set up, not sure, or
   takes over 10 seconds, your default agent starts.

An agent chosen on the task, or a profile from its parent task, always wins. The rules are personal.
You can describe a task on the page and see which rule fits; nothing starts. An open session shows
which rule chose its agent.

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

## Undoing file changes

Podium saves a task's files at the start and end of each agent turn. The **Git** panel lists these
checkpoints. Open one to see what differs from now, then restore one file or all of them.

- Only files go back, not the conversation. Agents in the folder are told which files changed.
- The files as they are now are saved first, so **Undo** brings them back.
- Files ignored by git, and new files over 10 MB, are not saved and stay as they are.
- Restoring all files is refused while an agent works there, and in the project's main folder.

The Git panel is off until you turn it on in Settings → Labs, and is offered there on the edge
channel only. How checkpoints are stored: [agents/checkpoints.md](agents/checkpoints.md).

## Drawing on an image

Open an image from a chat, a task or a file and choose **Draw**. Mark it with a pen, arrows, boxes,
circles or text, and add the result to the chat. The original image is not changed.
