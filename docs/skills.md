# Skills and profiles

Settings → Personal → Skills & profiles chooses which skills your agents can use, project by project.
Its profiles can choose MCP servers and plugins too.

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
- Podium never edits skill folders or an agent's own config. It can leave a skill out; it cannot
  turn on one that the agent's own config has switched off.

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

## In the code

- Projects, profiles, the default and what wins: `packages/model/src/settings/skills.ts`.
- Each agent's folders, plugins and launch switch: `skills` in its manifest,
  `packages/harness/src/adapters/*/skills.ts`; shared readers in `packages/harness/src/skill-folders.ts`.
- The list on the page: the machine query `skills.list`, answered by `apps/daemon/src/skills/list.ts`.
- At start, the server sends the names switched off and, with a profile, the names it keeps
  (`launch-config.ts`). The machine knows what is installed, so the daemon turns the profile into more
  names to leave out (`apps/daemon/src/skills/profile.ts`). Each adapter then uses its own switch.
- The page: `apps/web/src/features/skills`. Harness: `bunx vite --config vite.skills-harness.config.ts`
  in `apps/web`, then `/harness/skills.html`.
