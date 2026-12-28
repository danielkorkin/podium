# Skills and profiles

Settings → Personal → Skills & profiles chooses which skills your agents can use, project by project,
and adds new ones from skills.sh, SkillsMP or any git repository. Its profiles can choose MCP servers
and plugins too.

## What a choice does

- **On or off is per project.** Switching a skill in one project never changes another. It can be for
  every agent or for one.
- **A profile is a named set of skills to have on, and is always chosen per project.** Each project
  uses one profile or none, and picking one never affects another project; with none,
  every skill is on. Switches in the project win over its profile. Editing a profile changes every
  project that uses it.
- **A profile covers the skills that follow you**: those in your home folder, from plugins and from
  your account. A project's own skills and built-in ones stay on until you switch them off there.
- **A profile can also choose MCP servers and plugins.** Until you switch that on in the profile, it
  leaves them alone. See [MCP servers and plugins](agent-tools.md#profiles).
- **New projects start with the default profile** (or with every skill). Changing the default leaves
  the projects you already have as they are. A session outside any project uses the default too.
- Choices are personal (`skills` in your preferences) and go by the skill's **name**, so they apply
  on all your machines.
- They apply the next time a session starts, resumes or wakes. A running session keeps its skills.
- A choice never edits skill folders or an agent's own config. It can leave a skill out; it cannot
  turn on one that the agent's own config has switched off.

## Adding skills

Under **Add skills**, choose where the skills go, find one, read it and add it.

1. **Add to** every project (your home folder on one machine) or one project (its folder there).
   Commit a project's new files so that other worktrees and your team get them.
2. **Search** skills.sh or SkillsMP, **or paste a repository**: `owner/repo`, a GitHub, GitLab or
   skills.sh link, a git address, or a whole `npx skills add …` command.
3. **Review** shows the instructions the agent will read, every file, and for skills found in a
   catalogue the security checks published on skills.sh. A skill can hold scripts, and an agent that
   follows it works with your rights.
4. **Add** copies the commit you looked at. Nothing in it runs while it is added.

A skill added for every project is off in projects with a profile until the profile has it; the page
offers to put it there. Agents have a new skill from the next session they start.

What Podium does with the files:

- One copy goes in `.agents/skills`, and a link to it in `.claude/skills` for Claude Code. Other agents
  read the first folder. This is what `npx skills add` does, and Podium writes the same
  `~/.agents/.skill-lock.json` or `skills-lock.json`, so each can update or remove what the other added.
- A skill of yours with the same name, or one you edited since it was added, is kept unless you choose
  to replace it.
- Links inside a skill are left out: they could point at any file on the machine.
- The project list says where an added skill is from, with **Check for update** and **Remove**. Podium
  removes only skills that one of the two lock files names. Nothing updates by itself.

What is sent where: the machine sends your search words to the catalogue you picked, and fetches
repositories with git, using its own sign-in for private ones. skills.sh is asked for checks only about
skills opened from a catalogue or the suggested collections, never about a repository you pasted.
Podium sends no usage counts. Searching takes use of the machine; reading a repository, adding and
removing take managing it.

Limits: only `https` and `ssh` addresses without a password in them; SkillsMP allows about 50 searches
a day without an account; skills published on a website rather than in a repository only get a link.

## Which skills

The page groups skills by where they come from:

| Group | What it holds |
|---|---|
| In this project | Skill folders and slash-command files in the project. Pick the project to see them |
| Your skills | The same in your home folder, for every project |
| Plugin: *name* | Skills of a plugin that is switched on. One switch covers the whole plugin |
| From your claude.ai account | Skills Claude Code copies from the account, named `anthropic-skills:…` |
| Built in | Skills an agent program ships in a folder |
| Skills not listed here | Choices for a name Podium found no file for. Enter a name to switch it off in the project |

A choice goes by name, so it covers every skill with that name; the row says where the others are.

## Which agents

| Agent | Can one skill be switched off? | How | Checked |
|---|---|---|---|
| Claude Code | Yes | `skillOverrides`, and `permissions.deny` for plugin skills, in the settings Podium passes at launch | By running 2.1.358 |
| Codex | Yes | `-c skills.config=[…]` at launch | By running 0.156.1 |
| OpenCode | Yes | `permission.skill` in the config Podium passes at launch | By running 1.19.6 |
| Pi | Yes | A small extension Podium passes at launch | By running 1.5.0 and 1.12.0 |
| Grok | No | Only its own config file, for every session at once | By running 1.0.116 |
| Cursor, Antigravity | No | No known switch for one session | From their docs |

What the page finds for each agent, besides skill folders in the project and your home:

| Agent | Slash commands | Plugins | Built in | Not found |
|---|---|---|---|---|
| Claude Code | Yes | Marketplace and account plugins that are on | Yes, Claude Code is asked | Built-in skills that depend on your account |
| Codex | – | Those on in `config.toml` | Yes | |
| OpenCode | – | Yes, and skills from web addresses: OpenCode is asked | Yes | Those a project's own plugins add |
| Pi | – | Packages in its settings | – | Those an extension adds as it runs |
| Grok | Yes | Those enabled in `config.toml` | Yes | |
| Cursor | – | `~/.cursor/plugins/local` | – | Marketplace plugins |
| Antigravity | – | Unless `config.json` has them off | Yes | |

Asking a program runs it in an empty folder, without a model. Claude Code runs without your login;
OpenCode loads your own plugins, as it does in every session.

Limits:

- Claude Code refuses a switched-off plugin skill but still sees its name. For the other kinds the
  name is hidden too.
- Pi hides a switched-off skill from its model. You can still run it by typing `/skill:<name>`.
- A skill in a subfolder of a project (`apps/web/.claude/skills`) shows that folder: only sessions
  started in or below it have the skill. Git finds these, so ignored folders are left out.
- A skill that the agent's own config has off by name is shown as off, and cannot be switched on here.
  Codex entries by `path` and Pi's exclude patterns are not read.

## The `/` menu in chat

Typing `/` at the start of the chat box lists what the session's agent understands there: its skills
and slash-command files, and the agent program's own commands. Each row says where it comes from.
Typing narrows the list; ↑↓ move, Enter or Tab inserts, Escape closes. Enter on a command that is
already typed out sends it.

- Skills switched off for the project, or left out by its profile, are not listed. Neither are skills
  whose author marks them for the agent only (`user-invocable: false`), nor those of a subfolder the
  session is not in. The choices are read now, so one changed after the session started shows here
  before the agent has it.
- What is inserted is what that agent reads: `/pdf` in Claude Code, `$pdf` in Codex, `/skill:pdf` in Pi.
- The program's own commands are listed for Claude Code, which is asked, and for Grok sessions without
  a terminal. For the other agents only skills are listed.
- Claude Code's `/clear` starts another conversation inside the agent. Chat keeps the earlier messages and
  goes on with the new conversation.
- Claude Code commands that may open a screen, such as `/usage`, are listed only in sessions without a
  terminal. In a terminal session chat does not show the screen, and messages sent while it is open do
  not reach Claude. If you typed one anyway, switch to **CLI** and press Escape to close it.

## Saved prompts

Text you use often, kept under **Settings → Saved prompts** and inserted from the `/` menu in any
agent's chat. Saved prompts stand in their own group under the agent's commands, with a bookmark; a
prompt with a command's name is listed beside it and replaces nothing.

- Picking one puts its text in the box for you to edit. Nothing is sent. `/` also works in the middle
  of a message, where only saved prompts are offered: the text goes in at the cursor.
- When the machine has not listed the agent's commands after a second, the prompts are shown without
  them. The commands are there when you open the menu again.
- `{{branch}}` marks a place to fill in: letters, digits, spaces, `-` and `_`. The first is selected
  after you insert the prompt; Tab and Shift+Tab go to the next and the one before. A line above the
  box names the places still left. You can send anyway.
- A **personal** prompt is yours alone and offered in every chat. A **project** prompt can be used,
  changed and deleted by every member, is offered in that project's chats, and shows who wrote it and
  who changed it last.
- When somebody saved a prompt while you were editing it, your save is refused and their text is shown
  beside yours, for you to choose.
- A name has at most 80 characters and a text 20,000. A person or a project keeps up to 200.
- In the phone app, the bookmark button in a chat's message box lists them; it is there once you have a
  prompt for that chat. The text goes in at the cursor. The places left are named above the text: tap
  one to select it, then type. Prompts are added and changed on the web or in the desktop app.
- Agents cannot change saved prompts.

## In the code

- The `/` menu: the machine query `session.commands` (`apps/daemon/src/skills/session-commands.ts`);
  how each agent has a skill typed is `skills.typed` in its manifest. The menu itself is
  `apps/web/src/lib/slash-menu`, over a list of `SlashSource`s that `ChatComposer.tsx` hands it: another
  kind of entry is another source. Harness: `/harness/slash-menu.html`.
- Saved prompts: the synced record `savedPrompt` (`packages/model/src/entities/saved-prompt.ts`), written
  by `apps/server/src/modules/saved-prompts/records.ts`; the menu's source is
  `apps/web/src/features/chat/saved-prompts.ts` and the page `apps/web/src/features/saved-prompts`.
  What a chat offers and what is left to fill in, for the web and the phone:
  `packages/client-graph/src/saved-prompts.ts`. The phone: `SavedPromptsSheet.tsx` and
  `composer-prompts.tsx` in `apps/mobile/src/components`.
  Harness: `vite.saved-prompts-harness.config.ts`, then `/harness/saved-prompts.html`.

- Projects, profiles, the default and what wins: `packages/model/src/settings/skills.ts`.
- Each agent's folders, plugins and launch switch: `skills` in its manifest,
  `packages/harness/src/adapters/*/skills.ts`; shared readers in `packages/harness/src/skill-folders.ts`.
- The list on the page: the machine query `skills.list`, answered by `apps/daemon/src/skills/list.ts`.
- At start, the server sends the names switched off and, with a profile, the names it keeps
  (`launch-config.ts`). The machine knows what is installed, so the daemon turns the profile into more
  names to leave out (`apps/daemon/src/skills/profile.ts`). Each adapter then uses its own switch.
- Adding: the queries `skills.search` and `skills.preview` and the machine commands `skill.add` and
  `skill.remove`, in `apps/daemon/src/skills` (`catalogues.ts`, `repository.ts`, `preview.ts`, `add.ts`,
  `lock.ts`). What may be pasted: `packages/model/src/settings/skill-repository.ts`.
- The page: `apps/web/src/features/skills`. Harness: `bunx vite --config vite.skills-harness.config.ts`
  in `apps/web`, then `/harness/skills.html`.
