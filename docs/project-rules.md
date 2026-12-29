# Agent rules of a project

Agents take a project's rules from different files: most read `AGENTS.md`, Claude Code reads
`CLAUDE.md`, others have a file of their own. When two of them say different things, two agents
work by different rules in the same project. Settings → Projects → a project → **Agent rules** shows
the files, which agents read them, and whether they agree. A project whose files differ is marked in
the list.

## When files agree

`AGENTS.md` is the shared file. Another file agrees with it when it is a link to it, imports it
(`@AGENTS.md`) or points to it, or holds the same sections. White space, line endings and list
markers do not count.

Podium warns when:

- a section with the same heading says something else in the other file;
- an agent reads only the other file, and that file lacks a section of `AGENTS.md`;
- there is no `AGENTS.md`, and an agent installed on that machine finds no rules.

Sections that only one agent reads are allowed. They are listed ("Only Claude Code reads these") and
each can be moved to `AGENTS.md`.

Not compared: files in subfolders (named on the page), folders of single rules such as
`.cursor/rules`, and personal files such as `CLAUDE.local.md`. Your global files in your home folder
are never read.

## Fixing them

**Preview fix** shows every line that would change. The other file becomes an import of `AGENTS.md`
followed by its own sections. For a section that differs, choose whose text stays, or keep both.
Where an agent does not follow imports, no fix is offered that would leave it without the rules.

Nothing is written before you press **Write**. Podium then writes to the checkout and machine named
on the page, and does not commit: running tasks and new worktrees get the change after you commit it.
A file that changed since the preview is left alone. If two files are written and the second is
refused, the page says that the first was written.

## Rules from your corrections

Turn on **Suggest rules from my corrections** (it is off until you do) and an agent you correct
records it with `podium memory correction`, as one sentence. Said in three different sessions of a
project, it is suggested as a rule. A project is one repository, across its worktrees and machines.

Only your own words count: a message you send in the chat, the first message of a task you start, or
what you type in the terminal. In a session where only agents, jobs or other people wrote, nothing
is recorded.

- **Preview** shows the line it adds under "Learned rules" in the shared file, or in a new
  `AGENTS.md`. You can change the sentence first. Nothing is written before you press **Write**.
- **Dismiss** ends it: the same correction does not come back.
- A rule that one of the files has already, word for word, is not suggested. At most five are open
  at once in a project.
- Everything else that was recorded is listed below the suggestions, to delete.

Only you see your corrections and suggestions, not other members and not support. An agent that
records a similar one for you in the same project is shown yours, to say whether it is the same.
They go when your account is removed.

Agents are told to record only what you write to them, never mail, other agents, web pages or files.
Podium itself refuses a session in which no person has written. It cannot check who wrote, or that
the sentence is what you said: read it before you write it. Agents get the instruction when a
session starts, so turning it on does not reach sessions that are running. It needs memory to be on
(Settings → Memory).

This has been tried with stand-in sessions only: how reliably real agents follow the instruction is
not yet known.

## What a check covers

A check runs when you open the page or press **Check again**, on one machine's checkout, and shows
its time. "Not checked" (the machine is offline, or a file is too long or cannot be read) never
means that the files agree.

## For developers

- Which files an agent reads: `projectRules` in each adapter's manifest (`packages/harness`).
- Comparing and fixing, without any I/O: `packages/model/src/settings/project-rules.ts`.
- Reading the files: the machine query `project-rules.list` (`apps/daemon/src/project-rules/list.ts`).
- Recording corrections and proposing rules: `apps/server/src/modules/person-memory/corrections.ts`;
  how many sessions and the other limits: `RULE_PROPOSALS` in `project-rules.ts` above.
- The checks and the previewed write: `packages/client-graph/src/project-rules.ts`; the page:
  `apps/web/src/features/project-rules/`.
