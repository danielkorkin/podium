# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Plan first, then build.** Choose **Plan first** in the message box or when you start a task, and the agent uses its own plan mode: it reads the code and changes nothing until you approve its plan. The plan opens as a card where you approve it or say what to change. **Plan, then build** starts on the plan without asking. It works with Claude Code, Codex, OpenCode and Grok in the chat, and at the start of a terminal session where the agent has a flag for it. For Claude Code, Codex, OpenCode and Antigravity in a terminal, you or the Overseer approve the plan from Podium too, and **Plan, then build** approves it by itself. See [plan mode](docs/plan-mode.md).
- **Give an agent a secret with `/secret`.** Type it in a session's chat box or the New task box, on the web, in the desktop app or on the phone. The agent gets a private file on its machine, and the message only says where it is. See [chat secrets](docs/chat-secrets.md).
- **Away mode and the Overseer.** Press **I’m leaving** on the Overseer page, directly under New task, or turn it on in Settings → Overseer, from the command palette or with `podium away on`. Podium then accepts the recommended option of your sessions' prompts and offers, and a new Overseer agent keeps your agents working. For each kind of prompt you choose: accept, let the Overseer decide, or hold it for you. Merges and other steps that are hard to undo go to the Overseer unless you change it; payments and sign-ins always wait for you. Podium judges a command by its wording, so a script with a harmless name counts as ordinary. You can set when it ends by itself, and answer what waits without coming back. While the Overseer works your phone hears only of work that is blocked on you, at most every 15 minutes. When you are back you get a handover and the full log. See [away mode](docs/away-mode.md).
- **Agents ask to be told instead of polling.** With `podium monitor`, an agent watches tasks, sessions, timers, tests, branches, pull requests, plans and machines, and is woken when something happens. It can also have a command run again and again, once you approve that exact machine, folder, command and interval. An approval stays until you withdraw it in Settings → Overseer. See [monitors](docs/agents/monitors.md).
- **MCP servers and plugins in one place.** Settings → MCP & plugins sets up an MCP server once for every agent, and turns servers and plugins on or off everywhere or for one project. See [what each agent supports](docs/agent-tools.md).
- **Shared MCP servers start on first use.** A shared command server no longer runs in every open session: on macOS and Linux it starts when the agent first calls one of its tools. **Start with every session** turns this off for one server. See [when a command server starts](docs/agent-tools.md#when-a-command-server-starts).
- **Your own MCP servers start on first use too.** Command servers in your Claude Code and Codex config no longer run in every open session on macOS and Linux. Podium does not edit the config, and Settings → MCP & plugins has a switch to start one with every session. See [servers in an agent's own config](docs/agent-tools.md#servers-in-an-agents-own-config).
- **Profiles choose MCP servers and plugins too.** A profile under Settings → Skills & profiles can hold skills, MCP servers and plugins. Profiles are always per project: each project has its own, and a default covers new ones.
- **GitHub pull requests and issues.** A project on GitHub shows its pull requests, issues and branches, from its menu or the command palette. Start a task from a GitHub issue, and see or create a task's pull request on its page. Podium reads GitHub through the machine's own `gh` sign-in and stores no token. Projects without GitHub look as before; other git projects get only the branch list. See [GitHub](docs/github.md).
- **Pull request checks and review comments on the task.** See failing checks with their logs, and unresolved review comments, and send any of them to the task's agent to fix. Optional auto-fix sends failing checks by itself, up to 3 commits in a row. The agent pushes its fix; Podium never merges the pull request. See [failing checks and review comments](docs/github.md#failing-checks-and-review-comments).
- **Change the agent or model in the middle of a conversation.** Pick another agent or model in the message box, on the web or in the phone app, and your next message goes to it. The chat stays one thread, with a line where the other agent took over. Another agent gets the latest messages as context and works in the same folder; the one before it stops. If the switch cannot be made, your text stays in the box with the reason. See [changing the agent or model](docs/everyday-tools.md#changing-the-agent-or-model-in-a-conversation).
- **A used-up plan offers a way on.** When an agent stops on its plan's limit, the session names what you can use instead, with what is left on each: another of your credentials, another agent on that machine, or waiting for the reset. Nothing switches by itself.
- **Agent choice.** Under Settings → Agents, rules pick an agent profile for a task that starts with no agent chosen: by its label, type, project or title words, or by a rule in your own words that your background model reads. The first match wins, a choice on the task always beats a rule, and the session and the task page show which rule chose, or why none did. While the model decides you can cancel the start. If the model is unavailable, unsure or slower than 10 seconds, or the profile’s agent cannot run on the machine, the task starts with your default agent. **Test a task** there shows which rule would fit, without starting anything. The New task box, on the web and the phone, follows the rules too while you have picked nothing in it: it says what they will do, and what it shows starts when none fits. Cancel while an agent is being chosen and your text and attachments are back in the box.
- **Saved prompts.** Keep text you use often under Settings → Saved prompts, for yourself or for everyone on a project. Type `/` in any chat to insert one: it goes in the box for you to edit, and `{{named places}}` are selected for you to fill in. In the phone app, tap the bookmark in the message box. See [saved prompts](docs/skills.md#saved-prompts).
- **Same files in two tasks.** A task's page names the other active tasks whose worktrees change the same files, and says when git finds they would conflict, before either one lands. It is updated at the end of an agent's turn and on commits, so edits made during a turn show once it ends.
- **Live previews on phones without a preview domain.** On a self-hosted server that has one host name, `podium setup` can open previews on a second HTTPS port. It is off until an administrator turns it on, shows the risks first, and signs everybody out once. Each person can preview only their own tasks. On iPhone, iPad and Safari it works only while the server has one person. Before another app opens, Podium asks you to close pages of the last one that are still open; an app can hide from this. A preview domain is safer. See [a second port](docs/live-previews.md#a-second-port).
- **Agent rules that agree.** Settings → Projects compares a project's `AGENTS.md`, `CLAUDE.md` and similar files, marks a project whose agents get different rules, and offers a fix you see line by line before it is written. See [agent rules](docs/project-rules.md).
- **Hand a conflict to an agent.** When a task's rebase or merge stops on a conflict, its page lists the files and offers **Resolve with agent**. The agent gets the files, the commits of both sides and the briefs of both tasks, and finishes the rebase in the task's worktree. Your own agent on the task takes it at its next turn; otherwise a new one starts. Podium still does not merge by itself.
- **Project setup for new worktrees.** Commit `.podium/project.json` to copy files such as `.env` and run setup and teardown commands. Nothing runs until you approve it, and Podium asks again when it changes. See [project commands](docs/project-commands.md).
- **Rules from your corrections.** Turn on “Suggest rules from my corrections” in a project's Agent rules, and a correction you repeat in three sessions is suggested as a project rule, to preview, edit, write or dismiss. It is off until you turn it on, and only you see it. See [rules from your corrections](docs/project-rules.md#rules-from-your-corrections).
- **Test results on the task.** For a project that names a test command in `.podium/project.json`, the task shows its last run: passed, failed or incomplete, the counts, the names of failed tests and the commit tested. It says **Tests not run** when nothing ran, and says when the code has changed since. The result comes from a run Podium made, never from the agent's summary. Start one on the task or with `podium issue test`. See [project commands](docs/project-commands.md#tests).
- **Click a part of the app to comment on it.** In an app preview, press **Comment**, click an element and write what should change. The task's agent gets your words with a picture of the element, its page, selector and text. You see all of it before you send it. See [live previews](docs/live-previews.md#comment-on-a-part-of-the-app).

### Changed
- **One wait for a Claude Code limit, and it is Podium's.** A Claude Code session on a used-up plan still continues by itself after the reset, but now Podium waits: the session shows when it goes on, with Cancel, and the wait survives a restart. A long task goes on from reset to reset; if the plan is still used up and no work was done, the session stops and asks. As before, a reset more than a day away waits only if you choose it, and turning `autoContinueAtUsageLimit` off in your own Claude Code settings turns this off. Other agents wait when you choose it.
- **Messages no longer get lost in Claude Code's limit menu.** With that menu open, at a weekly limit too, a message was dropped or picked a row. Podium now closes the menu before it types, and holds the message if it cannot.
- **Auto-continue leaves a used-up plan alone.** It retries short rate limits and overloads as before.
- **The `podium` command sends its sign-in as an `Authorization` header to every HTTPS server,** next to the cookie. Until now only paired machines did. If your proxy checks that header itself, let Podium's through.
- **Creating a pull request needs access to the machine.** It uses the GitHub sign-in of the task's machine, so being able to edit the task is no longer enough. Agents follow the access of the person they work for.
- **Browser pages are recognised by their full address, port included.** Podium trusts its own address, the desktop app and the origins you name in `PODIUM_ALLOWED_ORIGINS`; other local ports are no longer trusted by default. If Podium runs behind a proxy that changes `Host`, set `PODIUM_PUBLIC_URL`. A refused page is logged with how to allow it. See [configuration](docs/configuration.md#podium_allowed_origins).

### Fixed
- **Checkpoints are there for everyone.** Podium saves a checkout's files at every agent turn, but only the Labs Git panel could show them. Open them from the task's page or an agent session's menu on the web: see what changed, restore all files or one, and undo.
- **A project setup that waits for you shows in the session too.** So does one that runs or failed, on the web and the phone, with a way to review or retry it. The agent works without it.
- **A resolved conflict no longer reads as failed.** After a rebase stopped on a conflict, the task follows git: resolved and finished, aborted, or still stopped after the agent ended its turn.
- **`podium issue action` exits 1 when a rebase, pull request or merge failed.** It printed `FAILED` and exited 0. 75 still means the machine has not taken it yet.
- **A previewed app cannot read what you type in Podium.** An app in a preview, or an HTML artifact with scripts, could take the keyboard at any moment, also from a hidden tab. Podium now closes it when it does that while you type, and shows none while you are in a password field. See [live previews](docs/live-previews.md#the-app-and-your-keyboard).
- **A start that fails gives your text back.** When a task started from New task cannot start, for example because its agent is not on that machine, its text and attachments return to the box with the reason, on desktop and phone. The failed session offers “Edit and try again”. Newer text in the box is never overwritten.

## [0.5.0] - 2026-12-31

**0.5.0 is about reliability: the things that have to work every time.**

- **Your chats stay with you.** They now live on your server, with images and full command output, and open even when the agent's machine is off.
- **Agents do what the screen says.** Working, Waiting, Idle, Needs you and Error mean the same everywhere, and messages, Stop and Continue work as they should.
- **Sessions come back.** They start again after their folder was deleted, and can always return from another machine.
- **Many smaller fixes**, from steadier scrolling in long chats to the Mac, Windows and Linux apps.

### Before you update
- You need free disk of 2.5× `podium.db` and a backup of `~/.config/podium/vault-default.key`. The server can't start without that key.
- Let agents finish, then update the server, machines and apps together.
- Superagent, Telegram and Shipping are gone.
- Coming from 0.3.1, signing in from another computer needs HTTPS.

[All upgrade notes](docs/data-and-upgrades.md#upgrading-to-050) · [Going back to 0.4.0](docs/data-and-upgrades.md#going-back-to-040)

## [0.5.0-edge.5] - 2026-12-31

## [0.5.0-edge.4] - 2026-12-31

## [0.5.0-edge.3] - 2026-12-31

## [0.5.0-edge.2] - 2026-12-31

## [0.5.0-edge.1] - 2026-12-31

## [0.4.0] - 2026-12-04

**Podium for teams: several people on one server, each with their own sessions, credentials and machines. Also new: Podium installs harnesses for you, and much less resource usage and faster starts.**

### Added
- **Several people on one server.** Invite members under Settings → Members. Tasks are shared, and each has one assignee. Sessions, mail and usage belong to whoever started them. Admins manage roles, removals and password recovery.
- **Credentials.** Settings → Credentials holds your API keys and subscriptions, including ChatGPT plans for Codex. Share one with everyone or chosen people, see which credential each session runs on, and switch it there.
- **Podium installs your agents.** Codex, Grok, OpenCode, Pi, Cursor and Antigravity can be installed and kept up to date by Podium, without touching your own installs.
- **Context gauge** with one-click compaction, a list of your sign-ins under Settings → Account, and `podium uninstall`.

### Upgrading from 0.3.1
- **Signing in from another computer needs HTTPS.** Plain-HTTP addresses other than `localhost` stop working; run `podium setup` to choose Tailscale, Cloudflare Tunnel or your own proxy. Machines connecting over plain `ws://` get no credentials, and are refused after February 2027.
- **Stored keys move into an encrypted vault.** Back up `~/.config/podium/vault-default.key` separately.
- **The first start takes longer** and needs free disk of about 2.5× `podium.db`; with less, the update stops and 0.3.1 keeps running.
- **Going back to 0.3.1.** Restore the pre-update database, clear the conversion markers, and reinstall with `--version 0.3.1`; changes made on 0.4.0 are lost. Follow the [rollback steps](docs/data-and-upgrades.md#going-back-to-031).

## [0.4.0-edge.4] - 2026-12-04

## [0.4.0-edge.3] - 2026-12-04

## [0.4.0-edge.2] - 2026-12-03

### Upgrading from 0.3.1
- **Going back to 0.3.1.** Restore the pre-update database, clear the conversion markers, and reinstall with `--version 0.3.1`; changes made on 0.4.0 are lost. Follow the [rollback steps](docs/data-and-upgrades.md#going-back-to-031).

## [0.4.0-edge.1] - 2026-12-03

**Podium for teams: several people on one server, each with their own sessions, credentials and machines. Also new: Podium installs harnesses for you, and much less resource usage and faster starts.**

### Added
- **Several people on one server.** Invite members under Settings → Members. Tasks are shared, and each has one assignee. Sessions, mail and usage belong to whoever started them. Admins manage roles, removals and password recovery.
- **Credentials.** Settings → Credentials holds your API keys and subscriptions, including ChatGPT plans for Codex. Share one with everyone or chosen people, see which credential each session runs on, and switch it there.
- **Podium installs your agents.** Codex, Grok, OpenCode, Pi, Cursor and Antigravity can be installed and kept up to date by Podium, without touching your own installs.
- **Context gauge** with one-click compaction, a list of your sign-ins under Settings → Account, and `podium uninstall`.

### Upgrading from 0.3.1
- **Signing in from another computer needs HTTPS.** Plain-HTTP addresses other than `localhost` stop working; run `podium setup` to choose Tailscale, Cloudflare Tunnel or your own proxy. Machines connecting over plain `ws://` get no credentials, and are refused after February 2027.
- **Stored keys move into an encrypted vault.** Back up `~/.config/podium/vault-default.key` separately.
- **The first start takes longer** and needs free disk of about 2.5× `podium.db`; with less, the update stops and 0.3.1 keeps running.

## [0.3.1] - 2026-11-06

### Fixed

- Fixed update failures in rare configurations.

## [0.3.1-edge.2] - 2026-11-06

### Fixed

- Restore macOS Codex transcript recovery when native hooks are missing or not yet trusted, and install hooks using the same verified Codex installation used to launch the session.
- Include all registration, retained-client recovery, bundled startup rescue, ownership-state and server-shutdown fixes from 0.3.1-edge.1.

### Testing

- This edge build includes the macOS Codex hotfix from commit 4543f1c2f. Packaged macOS agent acceptance and the full signed-update-after-rescue journey remain under verification.

## [0.3.1-edge.1] - 2026-11-06

### Fixed

- Desktop clients register automatically after sign-in so their companion runtime can receive managed updates, while preserving the installation identity and client-only role.
- Retained clients recover rejected credentials through a fresh verified sign-in. Expired pairing attempts stay bounded, and concurrent config changes are preserved.
- A newer matching-channel desktop bundle can rescue an older companion runtime at cold start, with checks that protect active updates, pinned targets, identities and data.
- Claiming desktop update ownership no longer stops the companion respawn monitor or shares the shutdown flag.
- Server shutdown waits for the turn reaper before draining the database scheduler, preventing a shutdown error.

### Testing

- This edge build is published for testing. Targeted component and combined Rust/server checks passed; the final combined lean gate, signed update after rescue, and macOS GUI lifecycle checks remain incomplete.

## [0.3.0] - 2026-11-05

**One flight deck for the whole mission, a calmer chat, and a server that uses far less memory.**

### What's new

- **Flight deck.** A task's deck now shows the whole mission in one view: its phases, every task and its state, who is working on what, what is blocked and by what, and the proposals that wait for you. Done work stays visible. Toggle it with ⌘B. The right sidebar moves to ⌥⌘B.
- **A calmer chat.** Tool runs and notes fold into quiet one-line rows, with the time in the margin. Mail between agents shows as "Note to …" cards, and compaction summaries show as quiet notes.
- **A calmer workspace.** The sidebar lists only your tasks, grouped by repository, on web and phone. Markdown opens in a full-height reading view with an outline and reading progress.
- **Less memory, faster start.** The server no longer keeps a copy of all your data in memory. In our benchmark of a large workspace it used about 330 MB instead of about 1.2 GB, memory stopped growing with the data, and it started 8–52% faster.
- **More reliable updates.** Large update downloads no longer fail when a machine pauses, and no update step can wait forever.
- **And more.** Select text in a reply or a review finding to quote it in your next message, fullscreen fixes on Macs with a notch, Codex questions in the question card, and many smaller fixes.

### Upgrading from 0.2.0

- Podium backs up your database automatically before migrating. Rolling back means restoring `~/.podium/podium.db.backup-vupdate-*`.
- Every client reloads once on first connect. Nothing is lost.
- The text of each issue's "design" and "notes" fields is appended to its brief, under a heading.
- Task colors are dropped.

## [0.3.0-edge.2] - 2026-11-05

## [0.3.0-edge.1] - 2026-11-04

**One flight deck for the whole mission, a calmer chat, and a server that uses far less memory.**

### What's new

- **Flight deck.** A task's deck now shows the whole mission in one view: its phases, every task and its state, who is working on what, what is blocked and by what, and the proposals that wait for you. Done work stays visible. Toggle it with ⌘B. The right sidebar moves to ⌥⌘B.
- **A calmer chat.** Tool runs and notes fold into quiet one-line rows, with the time in the margin. Mail between agents shows as "Note to …" cards, and compaction summaries show as quiet notes.
- **A calmer workspace.** The sidebar lists only your tasks, grouped by repository, on web and phone. Markdown opens in a full-height reading view with an outline and reading progress.
- **Less memory, faster start.** The server no longer keeps a copy of all your data in memory. In our benchmark of a large workspace it used about 330 MB instead of about 1.2 GB, memory stopped growing with the data, and it started 8–52% faster.
- **More reliable updates.** Large update downloads no longer fail when a machine pauses, and no update step can wait forever.
- **And more.** Select text in a reply or a review finding to quote it in your next message, fullscreen fixes on Macs with a notch, Codex questions in the question card, and many smaller fixes.

### Upgrading from 0.2.0

- Podium backs up your database automatically before migrating. Rolling back means restoring `~/.podium/podium.db.backup-vupdate-*`.
- Every client reloads once on first connect. Nothing is lost.
- The text of each issue's "design" and "notes" fields is appended to its brief, under a heading.
- Task colors are dropped.

## [0.2.0] - 2026-10-12

**A much more reliable chat, a much faster Podium, and safer updates.**

### What's new

- **Stability.** The chat view in sessions is much more reliable. Messages now reach the agent in most sessions, and messages sent between agents have been improved too.
- **Speed.** The client and the server are both much faster, especially on large workspaces.
- **Cost per task.** See what each task costs, on the task header and the usage sheet.
- **Pi.** The Pi agent is now fully supported.
- **Mobile app.** The mobile app has been much improved.
- **Windows and Linux desktop.** Experimental builds are available.
- **Safer updates.** Updates show live progress, and a failed one rolls back instead of stranding machines.
- **And more.** Many smaller UX improvements and new features.

### Upgrading from 0.1.0

- Podium backs up your database automatically before migrating. Rolling back means restoring `~/.podium/podium.db.backup-vupdate-*`.
- Every client reloads once on first connect. Nothing is lost.
- **Sessions that are running during the upgrade keep running.** Until they end, they stay on the old terminal host and have some limits. A reopened terminal may not fully repaint until the agent next redraws, and delivery confirmation for messages to them may be less definite. Hibernating and resuming a session moves it to the new host, and so does starting a new one.

## [0.1.1-edge.4] - 2026-08-31

### Added

- Updates are now a first-class release pipeline rather than a one-shot script: every release
  attempt writes a build record, one release child owns each approved build, the publisher writes
  a ledger and reads it back, and a proposal has to be approved before it can be published.
- Headless bundles for all four platforms are cross-built from Linux, and CI proves the Darwin
  payloads actually run on real Macs.
- A `dev` update channel that resolves through the attached server's own feed, with trust held per
  channel, so a build can be tried without touching the stable or edge feeds.
- Settings shows every component version on one line when they agree and marks the ones that do
  not, so a partial update is visible instead of silent.
- The desktop shell serves its webview UI from the connected server, and refuses to run a baked-in
  UI older than the data already on the device.
- Links that point at Podium now share one address space, so an agent's offer links are clickable
  and open where they should — in the app for our own URLs, in a real browser for everything else.
- Quota windows record what each plan window came to before it reset, and are drawn as wide as
  they actually were.
- The flight deck gained a launch box in the task panel, a foldable left sidebar, drag-and-drop
  onto an empty deck, starting a task before choosing an agent, and the mission brief set as prose
  with a draggable cutoff.
- Mobile gained a native iOS round: glass tab bar, CLI terminal, embedded fonts, platform symbols
  and value pickers, and an offer to refresh when the server serves a newer phone build.

### Changed

- Every install converges to a single `podium.service`, so a machine cannot end up running two
  runtimes that disagree about which one is current.
- The brand accent is bisque, on both web and phone.
- Agent management no longer blocks an update from proceeding.

### Fixed

- The updater recovers from the states that used to strand it: legacy snapshots are found at boot
  and their child killed on close, snapshot records whose file is gone are dropped, recovery
  snapshots are verified off the event loop, stale deferred promises are all restated rather than
  only the newest, and trust survives a key rotation.
- Malformed, schemeless and deep-link URLs keep their authored detail instead of being rewritten
  on the way through the shell.
- Transcript streaming holds its refresh ownership across StrictMode remounts, publishes its
  stream health, and no longer flickers back to a stale pending state.
- Interrupted chat sends are cancelled and targeted correctly instead of landing after the fact.
- Mobile bounds its dictation audio buffering, transcript cache writes and artifact preview reads,
  and carries PTY frames across the webview seam as bytes.
- Releasing works again on both halves. The desktop manifest builder demanded a Windows bundle
  that is no longer built, which threw away the Linux and macOS shells that had built and signed
  correctly; Windows is now optional there. The headless half could not fetch its Zig toolchain
  after Zig changed its tarball naming, and its pinned action was too old to follow.

## [0.1.1-edge.2] - 2026-08-21

### Fixed

- Fresh VPS onboarding now installs from the same stable or edge channel as the app presenting the
  command, instead of forcing stable installs onto edge.
- The first-task repository picker now follows recent repository ordering and selects the correct
  machine checkout when a repository exists on multiple machines.

## [0.1.1-edge.1] - 2026-08-20

### Added

- Desktop: macOS Intel builds. The desktop app now ships a signed, notarized x86_64 DMG alongside
  the Apple Silicon one, and Intel macs get auto-updates via their own updater feed entry.

### Fixed

- Web: bundle CodeMirror's singletons exactly once, fixing editor breakage from duplicated state.

## [0.1.0] - 2026-08-20

### Added

**The first stable release.** Podium is mission control for coding agents: run Claude Code, Codex,
and other agent CLIs on your own machines, and drive them from a fast web UI — at your desk or from
your phone.

Everything from the `0.1.0-edge` series is folded in here. `stable` is now a channel you can
actually install from, not a promise.

- **Real terminals, remotely.** Every agent runs in a persistent PTY session on your machine — the
  real CLI in a real terminal, not a `-p` flag wrapper around it. Attach from any browser; nothing
  dies when you close the tab, lose your connection, or reboot.
- **Mobile first-class.** The web UI is a PWA built for running agents from a phone: check on a long
  task, answer an agent's question, kick off the next one.
- **Agents that track their own work.** A built-in issue tracker with CLI and MCP surfaces that
  agents drive themselves — they claim issues, file work they discover, and report progress while
  you watch the board.
- **Worktree-native.** Sessions group by git worktree, so parallel feature work across worktrees is
  the default workflow rather than something you fight for.
- **Multi-machine.** One server, many daemons: pair a VPS or a second workstation with a code, and
  start agents on whichever machine has the repo.
- **Self-hosted, single binary.** A compiled Bun binary for the headless server and daemon, plus an
  optional native desktop app. Your code and your agent credentials stay on your machines.
- **Signed self-updates.** Every release carries Ed25519 signatures, and every update — headless or
  desktop — is signature-checked before it is swapped in.

Podium is pre-1.0 and moves quickly: `edge` tracks `main`, and `stable` is this. Please file what
you find.

## [0.1.0-edge.20] - 2026-08-20

## [0.1.0-edge.19] - 2026-08-20

## [0.1.0-edge.18] - 2026-08-20

## [0.1.0-edge.17] - 2026-08-20

### Fixed

- One desktop update operation now converges every connected headless machine before the native
  shell replaces its own server, janitor, supervised daemon, operator web app, and Expo web app.
- Installed server-only coordinators can fetch and atomically install their exact signed target,
  preserve server-only versus all-in-one roles across restart, and refuse schema-unsafe rollback.
- Native installs are pinned to the operation version so a moving edge feed cannot install a
  different release, and source-host systemd deployments now manage and restart janitor explicitly.

## [0.1.0-edge.16] - 2026-08-19

### Fixed

- Detached headless updates now resolve the daemon self-restart and coordinator-restart race
  before either successor claims the daemon role. The self-restarted process waits before
  run-registry takeover and yields when the coordinator replacement is already live, so two
  `--takeover` contenders cannot terminate each other and leave the update pending.

## [0.1.0-edge.15] - 2026-08-19

### Fixed

- Settings reports the native desktop bundle's complete edge version, and detached headless
  updates now use signed-feed delivery and restart the janitor, daemon, and server into the
  downloaded release. The coordinator starts the daemon before its final server takeover so
  the update no longer remains stuck at `Restarting…` after replacing the installed binary.

## [0.1.0-edge.14] - 2026-08-19

### Fixed

- Settings now reports the native desktop bundle's complete edge version instead of only
  0.1.0, so a successful desktop update is no longer offered again.
- Detached headless installs now accept signed-feed updates and restart their server, janitor,
  and daemon into the downloaded release. The daemon successor waits for its predecessor to
  release its listeners instead of racing it and exiting during startup.

## [0.1.0-edge.13] - 2026-08-19

### Fixed

- Settings now reports the native desktop bundle's complete edge version instead of only
  0.1.0, so a successful desktop update is no longer offered again.
- Detached headless installs now accept signed-feed updates and restart their server, janitor,
  and daemon into the downloaded release instead of remaining on the old live version at
  Restarting.

## [0.1.0-edge.12] - 2026-08-19

### Fixed

- Detached headless installs now report signed-feed delivery capability when `PODIUM_HOME` is
  absent, so a desktop-triggered update can actually grant them the published release.

## [0.1.0-edge.11] - 2026-08-19

### Fixed

- Published headless binaries now identify themselves as installed even when detached persistence
  does not export `PODIUM_HOME`, so the new coordinator restart handoff is actually enabled.

## [0.1.0-edge.10] - 2026-08-19

### Fixed

- Detached and systemd headless installations now restart their daemon, server, and janitor into
  the downloaded release instead of leaving an updated binary on disk with the machine stuck at
  `Restarting…`.
- Settings now shows the native desktop bundle's full release version, including its edge suffix,
  so a successful desktop update no longer looks like the unchanged base version `0.1.0` or gets
  offered again.

## [0.1.0-edge.9] - 2026-08-19

### Fixed

- The native desktop can now host sessions on this device without its supervised daemon exiting
  immediately and being restarted in a loop.
- Fresh edge desktop installs now keep the bundled server, VPS onboarding commands, and joined
  machines on the edge update channel from first launch.

## [0.1.0-edge.8] - 2026-08-19

### Fixed

- Podium now detects Claude Code logins stored in the macOS Keychain and can transfer that
  native login to another owned Mac through the existing guarded credential-propagation flow.

## [0.1.0-edge.7] - 2026-08-19

## [0.1.0-edge.6] - 2026-08-18

## [0.1.0-edge.5] - 2026-08-18

## [0.1.0-edge.4] - 2026-08-18

### Fixed

- Setting up a new VPS could show an install command for the `stable` channel, which has
  no release published, so pasting it into the VPS downloaded nothing. The command now
  appears only once Podium knows which release train to install from, and says so when
  that is not the channel this Podium updates on.
- Updating from the downloaded disk image failed with a generic "could not install"
  message. Podium now recognises that it is running from its disk image and says so
  before downloading anything: move it to Applications and open it from there.
- The desktop app could try to install from the `stable` channel even when `edge` was
  selected, then report that nothing is published on stable. The channel is never
  guessed now — if it is not yet known, the install waits rather than substituting one.
- A new version could be offered a few minutes before its macOS build finished
  publishing, so the update dialog and Settings showed different version numbers and
  the install could not succeed. A version is now offered only once every file it
  names is actually downloadable.
- Reloading the page while an update was running briefly offered to start the update
  that was already in progress.
- Updating no longer surfaces a raw `JSON` error. The server restart an update
  performs is part of the expected process: interrupted reads are retried once the
  server answers again, and writes are never retried.
- The update dialog no longer offers an update the server would refuse, and a page
  running an older build is offered a reload instead.
- The yellow bar the server stamped into the page is gone — it covered the interface
  and pointed at a button that did not exist. The in-app banner covers the same
  ground, and a new message appears only if the app genuinely fails to start.
- The desktop app now remembers which channel its build came from, so an `edge`
  build no longer checks `stable`.
- Desktop update failures now say what actually went wrong — nothing published on
  this channel, unreachable network, or a genuine download failure — instead of
  reporting every one of them as a failed download.
- Settings shows the version of each component only when they differ.

## [0.1.0-edge.3] - 2026-08-18

### Fixed

- The native macOS app now discovers Codex, Claude, OpenCode, and other supported harnesses
  installed by Homebrew or configured by the user's login shell, even when the app is launched
  outside a terminal.

## [0.1.0-edge.2] - 2026-08-17

## [0.1.0-edge.1] - 2026-08-17

### Added

- Initial public prerelease.

### Fixed

- Desktop (local all-in-one): the app failed at launch with "Podium could not
  open its private replica — The string did not match the expected pattern."
  The replica boot gate fetched `/auth/status` relative to the page, which in
  the desktop webview is answered by the bundled UI instead of the server; it
  now asks the server directly, and a non-JSON answer fails closed with a
  clear message.
