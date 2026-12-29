<h1 align="center">
  <img src="apps/desktop/src-tauri/icons/128x128@2x.png" alt="" width="56" align="absmiddle">&nbsp;Podium
</h1>

<p align="center"><strong>Think bigger. Your agents will keep track.</strong></p>

<p align="center">An open-source agent development environment. Work through an idea with your coding agent, then ask it to organize the tasks and coordinate the team. Keep the whole effort visible and under your direction.</p>

<p align="center">
  <a href="https://podium.do/">Website</a> ·
  <a href="https://podium.do/download">Download</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="https://podium.do/docs">Docs</a> ·
  <a href="https://github.com/madeinorbit/podium/releases">Releases</a> ·
  <a href="https://discord.gg/VaWtxQxSRU">Discord</a>
</p>

<p align="center">
  <a href="https://github.com/madeinorbit/podium/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/madeinorbit/podium?label=release&color=d97706"></a>
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
</p>

<p align="center">
  <img src="docs/assets/readme-hero.jpg" alt="The Podium desktop app: the task list, a flight deck with phases and tasks, and a coordinator's chat asking for a decision before the work lands" width="960">
</p>
<p align="center"><sub>Your projects, their tasks, and the agents doing the work, all in one place.</sub></p>

## More agents shouldn't mean more project management

You have agents that can write code, investigate a problem, review an approach, and test the result. But someone still has to split up the job, pass along findings, explain dependencies, and remember what hasn't finished. Usually, that's you.

Podium gives your agents a shared task system they can operate themselves. The agent you're talking to can become the coordinator: create subtasks, bring in other agents, link dependencies, and track their results. You see the same work on the board and the flight deck, and can join any conversation along the way.

Start with a rough idea. Work out the approach together. Then give your agent a bigger job.

## One conversation. The right agents for the job.

For a feature you've already discussed, try a prompt like this:

> Act as the coordinator. Break this into phases and subtasks, and link their dependencies. Ask Claude Code to propose the architecture and Codex to review it. After we've agreed on the approach, delegate implementation into separate tasks that can run in parallel. Have Grok test the result against our original plan. Keep the tasks updated and bring decisions back to me.

Pick the agents and models you want for each part. Podium supports cross-agent delegation and communication across Claude Code, Codex, Grok, OpenCode, Cursor, and Pi. Use the agents you've set up on your machines; their accounts and usage limits still apply.

**Be explicit about coordination.** Ask for phases, subtasks, dependencies, and reviewers. Those instructions shape how the agent uses Podium's tools. You can change the plan in conversation as you learn more.

## A closer look

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>See the whole mission</h3>
      <p>The flight deck shows every phase and task, who is working on what, what is blocked and by what, and what needs you. Done work stays in view.</p>
      <a href="docs/assets/readme/team-view.png"><img src="docs/assets/readme/team-view.png" alt="The flight deck shows the coordinator, phases, running tasks, and lines from a task to the tasks it blocks" width="420"></a>
    </td>
    <td width="50%" valign="top">
      <h3>Shape the workflow as you talk</h3>
      <p>Discuss the approach, choose agents for different jobs, and change the plan. Your coordinator keeps the tasks connected.</p>
      <a href="docs/assets/readme/coordinator-chat.png"><img src="docs/assets/readme/coordinator-chat.png" alt="A coordinator answers a developer's question about two parallel tasks and who owns which files" width="420"></a>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Give new ideas somewhere to go</h3>
      <p>Capture your ideas in tasks. Agents also create proposals for improvements they discover while working. Review them, add them to the backlog, or start when you're ready.</p>
      <a href="docs/assets/readme/proposed-task.png"><img src="docs/assets/readme/proposed-task.png" alt="A task an agent proposed while writing a changelog, with a planned agent and a Start work button" width="420"></a>
    </td>
    <td width="50%" valign="top">
      <h3>Stay involved in the decisions</h3>
      <p>Ask for a comparison, inspect the evidence, and discuss the result. Agent offers keep the decision beside the work.</p>
      <a href="docs/assets/readme/agent-offer.png"><img src="docs/assets/readme/agent-offer.png" alt="An agent asks for a decision on a draft page, with screenshots and an HTML draft attached and buttons to approve or request changes" width="420"></a>
    </td>
  </tr>
</table>

## The task system is what makes the team work

An issue in Podium holds the goal, the breakdown, dependencies, and progress. Agents create and update that structure directly through Podium's CLI and MCP tools. The same issues are what you use to understand and steer the work.

That gives coordination somewhere to live beyond a single conversation. A session can end while the task, its brief, and its recorded progress remain available to the next agent. A follow-up can wait on a prerequisite without you keeping it in your head.

Work is organized around tasks. Each issue can own its branch and workspace, with several agents contributing to it. Separate implementation tasks can have separate workspaces; agents sharing one workspace still need clear ownership of their changes.

<p align="center">
  <img src="docs/assets/readme/task-board-framed.png" alt="Podium's board shows tasks from proposed through backlog, planning, in progress, and review, with an epic's progress, active agents, and blocked tasks" width="100%">
</p>
<p align="center"><sub>The same project, seen across tasks. Agents' work and dependencies stay visible as the effort grows.</sub></p>

## Everything around the task

The tools you reach for while agents work are part of the task, not another tab.

**While agents work**

- **[Change the agent or model mid-conversation](docs/everyday-tools.md#changing-the-agent-or-model-in-a-conversation).** Pick another one in the message box and your next message goes to it, in the same thread and folder.
- **[See the app and click what should change](docs/live-previews.md).** Run a task's app beside the chat, click a part of it, and send your comment to the agent with a picture.
- **[Undo file changes](docs/everyday-tools.md#undoing-file-changes).** Podium saves a task's files at every agent turn. Restore all of them or just one.
- **[A way on when a plan runs out](docs/everyday-tools.md#when-a-plan-is-used-up).** Continue on another account, with another agent, or after the reset.
- **[Away mode](docs/away-mode.md).** While you're gone, Podium accepts the recommended option of prompts and offers, merges included, and an overseer agent keeps idle sessions going. It's off until you turn it on.

**Before work lands**

- **[Pull requests on the task](docs/github.md).** Start a task from a GitHub issue, create its pull request, and send failing checks and review comments to the agent. Optional auto-fix sends failing checks by itself.
- **[Test results you can trust](docs/project-commands.md#tests).** The task shows what Podium saw when the tests ran, not what an agent said about them.
- **[Conflicts, early](docs/everyday-tools.md#tasks-that-change-the-same-files).** See which tasks change the same files, and hand a stopped rebase to an agent.

**Set up once**

- **[MCP servers, plugins](docs/agent-tools.md) and [skills](docs/skills.md) in one place.** Set them up once for your agents, and choose per project what is on.
- **[Agents and credentials](docs/agents-and-credentials.md).** Podium can install coding agents for you. Pick the key or subscription each session runs on.
- **[Project setup](docs/project-commands.md) and [agent rules](docs/project-rules.md).** Prepare every new worktree the same way, and keep `AGENTS.md`, `CLAUDE.md` and similar files in agreement.
- **[Several people on one server](docs/releases/multi-user-instance.md).** Tasks are shared. Sessions stay with the person who started them.

Some of these are newer than the latest packaged release; the [changelog](CHANGELOG.md) says which.

## A project that made it click for us

We used Podium to build a competitor research and comparison system. We asked the initial chat agent to coordinate the effort, establish a research contract, and organize the phases. More than 50 research agents investigated competitors in parallel. Prototype and production tasks for hundreds of comparison pages were already in the task system, waiting on the research they needed.

We could discuss the approach and follow the work without manually handing every result to the next agent. That's the experience we're building Podium around: taking on work that would otherwise be too much coordination to enjoy.

## Give your agents a machine of their own

Run locally or install Podium on your own VPS. Agents on that server can keep working when your laptop is off. Reconnect from your desktop or any browser, including on your phone.

[Set up your own server →](#run-on-your-own-vps)

## Get started

Podium is pre-1.0 and moving quickly. This README describes current development; check the [release notes](https://github.com/madeinorbit/podium/releases) for what's in a packaged build.

See the [update guide](https://podium.do/docs/guides/update-backup) for stable and edge channels.

### Start on your desktop

**[Download Podium →](https://podium.do/download)**

The download page picks the build for your machine. macOS is supported on Apple silicon and Intel; the Linux AppImage and the Windows installer are experimental. See the [installation guide](https://podium.do/docs/getting-started/install) for details.

Open Podium, set up the coding agents you want to use, and start with a repository and a task. You can begin with one agent, then ask it to coordinate a larger effort when you're ready.

### Run on your own VPS

Install the headless server on Linux x86_64 or ARM64:

```bash
curl -fsSL https://podium.do/install.sh | sh
```

Follow the setup prompts. If setup didn't run during installation, run `podium setup`. Run `podium` to start the instance; it prints the browser URL. If your shell doesn't yet find the command, open a new login shell so the installer's PATH change takes effect.

The [installation and networking guide](https://podium.do/docs/getting-started/install) covers remote access through Tailscale, Cloudflare, or your own reverse proxy. Connect from the desktop app or a browser, including your phone's browser. A native iPhone app is in private beta.

To add another machine, copy the pairing command from **Settings → Machines → Add machine** and run it there. Choose where your agents work while keeping the task system in one place.

### Guides

- **In a task:** [everyday tools](docs/everyday-tools.md) (saved prompts, changing the agent, used-up plans, conflicts, file undo), [live previews](docs/live-previews.md), [chat secrets](docs/chat-secrets.md) and [away mode](docs/away-mode.md).
- **For a project:** [project commands](docs/project-commands.md) (setup, run, test), [GitHub](docs/github.md) (pull requests, issues, checks) and [agent rules](docs/project-rules.md).
- **For your agents:** [agents and credentials](docs/agents-and-credentials.md), [skills, profiles and saved prompts](docs/skills.md) and [MCP servers and plugins](docs/agent-tools.md).
- **For your server:** [machines](docs/adding-a-machine.md), [several people on one server](docs/releases/multi-user-instance.md), [configuration](docs/configuration.md) and [data and upgrades](docs/data-and-upgrades.md).

### Build from source

Follow [CONTRIBUTING.md](CONTRIBUTING.md) for prerequisites and setup, and [ARCHITECTURE.md](ARCHITECTURE.md) for the system design.

## Build it with us

Tell us about the job you tried to hand to your agents and where you still had to do the coordination yourself. Those are the problems we want to hear about.

- [Join the conversation on Discord](https://discord.gg/VaWtxQxSRU).
- [Report a bug or suggest an improvement](https://github.com/madeinorbit/podium/issues).
- [Contribute a change](CONTRIBUTING.md). Bug fixes, documentation, and ideas are welcome.
- Report vulnerabilities privately using [SECURITY.md](SECURITY.md).

[Apache License 2.0](LICENSE). © 2026 Michael Wirth, Till Felippi and the Podium contributors. See [third-party notices](THIRD-PARTY-NOTICES.md).
