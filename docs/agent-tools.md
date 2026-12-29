# MCP servers and plugins

**Settings → MCP & plugins** decides which MCP servers and plugins agents start with, for every
project or for one. A project's page (Settings → Projects) opens the same controls for that
project. Admins change them; members can look. A change counts from the next time a session starts
or resumes.

To have different ones on for different kinds of work, use a [profile](#profiles).

## Shared MCP servers

Set a server up once and every agent you choose starts with it, whichever provider it is from. A
server is a command each session runs on its own machine, or a web address. Turn it on or off for
every project, and answer differently in one project.

Mark a header or variable **Secret** and its value is stored encrypted on the server. It is sent to
a machine only when a session starts, never appears in an agent's command line, and is not saved in
Podium's database there. For most agents Podium writes it to an owner-only file in the session's
runtime folder, because that is how the agent reads it. An agent runs as you and can read such files,
as it can its own config. If a secret's value is missing, agents start without that server.

### When a command server starts

On macOS and Linux, a shared command server starts when a session's agent first uses it, so idle
sessions do not each keep one in memory. Until then a small stand-in (`podium-host mcp`, about
2 MB) tells the agent which tools the server has, from what an earlier session was told.

- **The first session** of an agent in a project has nothing saved, so it starts the server to ask.
  If the agent does not use it within a minute, the server stops again.
- **Saved tool lists** are used for a day, and are read again each time the server starts. If they
  changed, the agent is told. A changed command, argument or variable starts over.
- **Each session has its own process**, which runs until the session ends.
- **If the server cannot start,** the agent sees the error at its first call instead of at its start.

Turn on **Start with every session** for a server that works in the background, such as one that
watches files. Also turn it on if your organization's agent policy allows or blocks MCP servers by
command: the policy sees the stand-in's command, not the server's.

On Windows a shared server starts with every session.

### Servers in an agent's own config

The command servers you set up in Claude Code or Codex yourself start on first use too, on macOS and
Linux. Podium does not edit the config: it gives each session the same server under the same name,
with the stand-in in front, and the agent uses that one instead. Tool names and the rules you set
for them stay the same. To have a server run from the start, turn on **Start … with every session**
under its name in **Already set up in your agents**.

These still start with every session, as the agent does it:

- servers from a project's config (such as `.mcp.json`), ones added for a single folder, and any
  server whose name a project also uses, so the agent still asks whether to trust them;
- servers that come with a plugin;
- all of an agent's servers, when a rule on this machine allows or blocks servers by command, or
  when a device manager set the agent up. The same goes for Codex when its organization sends it
  settings;
- all of an agent's servers, when its config cannot be read;
- an agent process that starts again by itself after the Podium daemon restarted.

Claude Code keeps a copy of the rules its organization's server sends. On a machine where it has
never run, that copy is not there yet, so Podium cannot see such a rule for the first session.

Podium does not approve a shared server's tools: the agent asks as it does for any other server.
Agents acting for a person cannot change these settings, because a shared server is a command to run.

To give one running agent a value once, use [`/secret` in the chat box](chat-secrets.md).

## Profiles

A profile is a named set of things to have on, and each person has their own. It is the same profile
that chooses [skills](skills.md). Make one under **Settings → Skills & profiles → Profiles and
defaults**, open it, and switch on **Choose them in this profile**. It starts with every MCP server and plugin
that is on; switch off what the profile should leave out.

**Profiles are always per project.** Each project uses one profile or none, and picking one never
affects another project. Editing a profile changes every project that uses it.

- **In a project:** pick the profile on the Skills & profiles page, or as **Your profile here** when
  MCP & plugins shows one project.
- **Default:** **New projects start with** sets the profile for projects you add later and for
  sessions outside any project. Projects you already have keep theirs.

What decides, first to last:

1. The project's own **On here** or **Off here**.
2. Off for every project: stays off, whatever a profile lists.
3. The profile, if the project uses one that chooses tools: only what it lists is on.
4. Otherwise it is on.

A profile covers shared servers and what your agents have in every project. MCP servers and plugins
from a project's own config stay on unless they are switched off for that project. A profile goes
by name, so one entry covers every agent that has the tool, on every machine. Something you set up
later stays off in the profile until you switch it on there.

A profile can only leave out what the table below says an agent can start without. If a machine
cannot read an agent's config when a session starts, that agent's own tools stay on. Shared
servers still follow the profile.

## Tools an agent already has

The page also lists the MCP servers and plugins in each agent's own config on a machine. Podium never
edits that config. Turning one off starts sessions without it.

| Agent | Shared servers | Turn off its own MCP servers | Turn off its own plugins |
|---|---|---|---|
| Claude Code | yes | yes | yes |
| Codex | yes | yes | yes |
| OpenCode | yes | yes | no |
| Grok | yes | terminal sessions only: the server starts, its tools are refused | no |
| Pi | yes, from Pi 1.6 | the server starts, its tools are refused | no |
| Cursor | yes | no | no |
| Antigravity | yes | no | no |

Connectors added on claude.ai are not in Claude Code's files, so they are not listed.

If the Podium daemon restarts while a chat session is open and that session's agent has to start
again by itself, it comes back without the shared servers. Start or resume the session to get them.
