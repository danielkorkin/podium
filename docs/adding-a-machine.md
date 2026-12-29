# Installing Podium & adding machines

Podium runs as a coordinating **server** plus one or more per-machine **daemons**. The
daemon wraps the agent CLIs (`claude`, `codex`) over a PTY on the machine it runs on, and
dials the server over a WebSocket. One install can be both at once (`all-in-one`), or you
can run a lightweight daemon on a VPS that joins an existing server.

This guide covers installing a fresh instance, making it reachable without a domain, and
joining extra machines to it.

## Install a new instance

One line, no build toolchain:

```bash
curl -fsSL https://podium.do/install.sh | sh
```

`install.sh` is a **bootstrap**. It selects the prebuilt Linux x86_64 or ARM64 headless bundle,
installs the few tools it needs to download and verify one (a downloader, `base64`, `openssl`,
`tar`, `gzip`, CA certificates) with the host package manager, verifies the bundle's Ed25519
signature, installs to `~/.local/share/podium` with a `podium` symlink in `~/.local/bin` — and
then hands control to that verified binary, which does everything else. The verified binary is
both the trust boundary and the interface boundary, so from that point the install runs from
signed code [POD-3274].

Because it reconnects `/dev/tty`, the piped form above still gets a real terminal: on an
interactive host the installer walks the setup questions itself, so one paste leaves you with a
configured machine. Without a terminal (CI, a provisioning script) it installs, reports, and
leaves the configuring to `podium setup`.

### `PATH` persistence

The installer appends a small guarded block to the startup files of the shells it supports —
`~/.profile`, `~/.bashrc`, `~/.zshrc`, plus `~/.bash_profile` / `~/.bash_login` / `~/.zprofile`
when they already exist (each shadows `~/.profile` for its shell) and
`~/.config/fish/conf.d/podium-path.fish` for fish. Each block only prepends `~/.local/bin` when
it is not already on `PATH`, so re-running the installer or sourcing a file twice never stacks
duplicates. The **current** shell is not affected: open a new login shell, or run
`export PATH="$HOME/.local/bin:$PATH"` once.

Set `PODIUM_NO_MODIFY_PATH=1` to skip this entirely (for images or config management that own
`PATH` themselves); the installer then just names the directory to add. Systemd services do not
read shell startup files at all — the user units ship their own `Environment=PATH`, so the daemon
finds the agent CLIs regardless of this setting.

If setup did not run inline — no terminal, or you declined — `podium` with no config runs in
`all-in-one` mode (server + daemon in one process) on port **18787** and prints a setup URL.
You have two ways to finish setup:

- **Web setup** — open the printed URL (`http://localhost:18787/`) in a browser and walk
  through the networking step in the UI.
- **Terminal setup** — run `podium setup` to do the same networking step interactively in
  the terminal (handy on a headless box with no browser). On a TTY this runs the prompt
  flow; otherwise it falls back to printing the web URL.

The prebuilt headless targets are Linux x86_64 and ARM64. Other operating systems or CPU
architectures must build from source (see `../CONTRIBUTING.md`).

## Make it reachable (no domain needed)

Setup asks how this instance should be reachable. All options give you an encrypted
`https://` URL without owning a domain. The web UI and `podium setup` offer the same four
choices; pick one, run the command it shows, then paste back the resulting URL.

| Option | Command | Reach | Notes |
|--------|---------|-------|-------|
| **Tailscale Funnel** (public, recommended) | `tailscale funnel 18787` | Anywhere on the internet | Real cert, no domain. Funnel uses ports **443 / 8443 / 10000** and must be **enabled in your tailnet ACL**. |
| **Tailscale Serve** (private) | `tailscale serve 18787` | Only devices on your tailnet | Tailnet-only; nothing is exposed publicly. |
| **Cloudflare quick tunnel** | `cloudflared tunnel --url http://localhost:18787` | Anywhere on the internet | Instant public URL, no account. **The URL changes on every restart** — demo-grade. |
| **Manual reverse proxy** | _(your own Caddy/nginx/etc.)_ | Wherever you proxy it | Paste the `https://` URL your proxy serves. |

Replace `18787` with your port if you changed it (`port` in `~/.podium/config.json`).

After you paste the URL, setup saves it as `publicUrl` in `~/.podium/config.json` and asks
you to restart `podium` to apply.

## HTTPS for sign-in

Sign-in from another computer requires HTTPS. If you previously used a LAN address
such as `http://192.0.2.10:18787`, switch your browser, desktop app, phone app and CLI
to the server's HTTPS address. Existing HTTP sessions do not bypass this requirement.
Plain HTTP on `localhost` or `127.0.0.1` on the server itself keeps working, including
the all-in-one desktop app's own connection.

On the server, run `podium setup` and choose a networking option to configure HTTPS
and save its address. For private access, install Tailscale on the server and each
client device, then run `tailscale serve 18787` on the server. Use the HTTPS address
it prints. For public access, use Tailscale Funnel, Cloudflare Tunnel or a reverse
proxy with a certificate trusted by your clients. Replace `18787` with your configured
port. To change an existing installation's advertised address, run `podium setup` and
choose **Change how this machine is reached (its URL)**.

For example, Caddy on the server can terminate HTTPS for a domain you control:

```caddyfile
podium.example.com {
    reverse_proxy 127.0.0.1:18787
}
```

Point the domain at the proxy and allow the ports it needs to obtain and serve its
certificate. Keep Podium's backend listener private. A proxy must set
`X-Forwarded-Proto: https` and append the original client address to
`X-Forwarded-For`; Caddy's `reverse_proxy` does this. A loopback-bound Podium listener
trusts one local proxy hop by default. If the proxy reaches a non-loopback backend,
set `PODIUM_TRUSTED_PROXY_HOPS=1` in the **server process environment**, and restrict
backend access to that proxy. Use the actual hop count for a longer trusted chain.
Restart Podium after changing these process settings. Setting the public address
alone does not make HTTP secure or enable trust in forwarding headers.

Podium accepts a browser page only at its own full address: scheme, host and port. Behind a
proxy it learns that address from the `Host` and `X-Forwarded-Proto` the proxy passes on, or from
the public URL. A proxy that does neither gets `cross-origin request refused` in the server log
([configuration.md](configuration.md#podium_allowed_origins)).

The same applies to the `/daemon` WebSocket when the proxy carries it: the proxy must
forward `X-Forwarded-Proto` and `X-Forwarded-For` for it too. A proxy that strips
them fails closed: a daemon that reaches Podium through it is treated as an
unencrypted connection from another computer, and it receives no credentials. Podium
recognises a daemon on its own computer by the loopback peer address and by the
request's `Host`, which must be `localhost` or a loopback address. A proxy that
rewrites `Host` to its loopback upstream (for example nginx's plain
`proxy_pass http://127.0.0.1:18787` without `proxy_set_header Host $host`) and also
strips the forwarding headers is not supported: the server cannot tell its traffic
from its own daemon's. Keep the original `Host`, or forward the headers above.

For direct TLS, configure both `PODIUM_TLS_KEY_FILE` and `PODIUM_TLS_CERT_FILE` in the
server process environment, then restart. The certificate must be trusted on every
client. Advertise the reachable HTTPS address with `PODIUM_PUBLIC_URL` when deployment
configuration owns it, or save it through the URL option in `podium setup`. Podium reports this
address in its HTTP refusal so clients can show where to reconnect. It never guesses
an HTTPS address from the HTTP hostname.

### Keeping a quick tunnel's URL current

A Cloudflare quick tunnel gets a new `https://<random>.trycloudflare.com` address every time
`cloudflared` restarts. If you chose it, let Podium look after `cloudflared` instead of running
it yourself:

```sh
podium tunnel enable     # a systemd user service: podium-tunnel.service
podium tunnel disable    # stop it and remove the service
```

The service runs `podium-tunnel`, a small program shipped beside `podium`. It starts
`cloudflared`, restarts it (with backoff) whenever it dies, and hands each new URL to the
server over a local socket only your user can open. The server records it as `publicUrl` and
publishes it to Podium Connect straight away, where joined machines look it up when their
connection fails. Nothing starts unless you run `enable`; it refuses unless setup's
reachability choice is the Cloudflare quick tunnel, and it refuses when `PODIUM_PUBLIC_URL` is
set (the deployment owns the URL then). It is separate from the Podium service on purpose, so
restarting or updating Podium keeps the tunnel, and its URL, as they are.

### Why the tunnel only needs to reach the server

The **daemon dials out to the server** over the tailnet (or your tunnel) — the connection is
daemon → server, not the other way around. So a VPS that runs only a daemon needs **outbound**
reachability to the server's URL; it never has to be publicly reachable itself. With
Tailscale, both machines are on the same tailnet and the daemon↔server traffic rides that
encrypted link directly, even when the public Funnel URL is only used by your browser.

### A daemon on another computer needs an encrypted connection

Podium sends credentials (API keys and other secrets it holds) to a machine only over a
connection the server itself judged safe: a `wss://` address, a daemon on the server's own
computer, or an address inside a network an admin trusts. A daemon on another computer that
connects over plain `ws://` keeps working for now, but it receives no credentials. Its row in
**Settings → Machines** shows **Not encrypted**, and its log says so at start. **Plain `ws://`
connections from other computers stop being accepted after February 2027** (the code that
still accepts them is marked `LEGACY(remove-after: 2027-02)`). To fix it, give the server an
`https://` address (any of the reachability options above), or, when your machines talk over
a private encrypted network such as a tailnet, add that network's range under **Settings →
Machines → Trusted networks** (for example `100.64.0.0/10`).

## Add a machine to an existing server

Once the first instance has finished setup (it has a `publicUrl`), pairing a second machine
is a single copy-paste — you never type a URL, a `--server`, or a `--pair` flag by hand.

1. In the web UI go to **Settings → Machines → Add machine**. This mints a one-time pairing
   code and shows a ready-to-run command.
2. Copy the one line. It looks like:

   ```bash
   sh -c '<download bootstrap>' sh https://podium.do/install.sh --channel stable --agents codex,claude-code,grok --join <TOKEN>
   ```

   The UI supplies the complete command (the shortened placeholder above is only for
   illustration). It bootstraps a downloader when needed; the `<TOKEN>` embeds the server's
   URL plus the fresh pairing code, so one paste does everything without prompts.
3. Paste it on the new machine (e.g. your VPS over SSH).

The installer downloads the architecture-matched bundle, installs Codex, Claude Code, and
Grok, then in `--join` mode it:

- writes a `daemon`-mode config (`serverUrl` + one-shot pairing code) to
  `~/.podium/config.json`,
- securely receives allowlisted native-agent credential files from an online machine,
- installs a **systemd `--user`** unit at `~/.config/systemd/user/podium.service`,
- enables lingering and starts it (`systemctl --user enable --now podium`), or starts
  a detached daemon automatically when user systemd is unavailable.

The new machine then shows up under **Settings → Machines**. The pairing code is single-use
and expires after 1 hour; click **New code** for a fresh one if it lapses.

> **"Finish setup to get a one-line join command."** If the Add-machine dialog shows only a
> pairing code and this message, the server hasn't completed its networking step yet — there's
> no `publicUrl` to embed. Finish setup on the server first.

> **Repos live per machine.** Each daemon wraps agents against its own filesystem. When a
> selected machine does not yet have a repository, Podium clones its configured origin into
> `~/podium-repos` before starting or handing off the session. Repositories without a clone URL
> still need to be provisioned manually.

### After it joins

- **Agents:** open the machine under **Settings → Machines** to install more agents, update them or sign
  them in. See [Agents and credentials](agents-and-credentials.md).
- **Pull requests and GitHub issues:** install the GitHub CLI there and run `gh auth login`. See
  [GitHub in a project](github.md).
- **Other people:** a machine has one person who looks after it and decides who else may run agents on
  it. See [several people on one server](releases/multi-user-instance.md#machines).

## The `podium` command on a paired machine

On a machine that only runs a daemon, paired to a server elsewhere (every machine of a hosted
workspace is), the `podium` command talks to that server: the HTTP form of the `serverUrl` the
daemon dials. On the server's own machine it talks to the local server, as before.
`PODIUM_STATE_DIR` and `PODIUM_PORT` still select another local instance. A machine with no
server of either kind says so: *This machine is not connected to a Podium server.*

**Agents need nothing.** A command an agent runs inside a session goes through the daemon's
agent relay, with the session's own scope, and works the same on every machine.

**A person signs the command in once per machine** with the same pairing a phone uses:

1. In a client app signed in to the workspace (web, desktop or phone), open
   **Settings → Account → Pair a phone** and copy the link.
2. On the machine, run `podium auth login '<link>'` (without a link it asks for one). It prints
   three words.
3. Check that the client app shows the same three words and approve there. The command
   finishes by itself.

Pairing needs the server's HTTPS address. The sign-in is listed as **Command line** under
**Where you're signed in** (and in the hosted account's sign-ins), ends with the client app
sign-in that approved it, and stops working at the next call when the person is disabled or
removed. Ctrl-C or an expired code leaves nothing anyone can redeem. It is kept for that server
only (`cli-sign-ins.json` in the state directory, owner-readable), so pairing the machine to
another server sends it nowhere. `podium auth logout` ends it at the server and forgets it
here. `podium status` shows the server and the sign-in state.

Without a sign-in a command answers *Not signed in to `<server>`. Run `podium auth login`.*,
with exit code 1 (`--json`: `{"ok":false,"error":…}`); a server that cannot be reached, a
sign-in the server no longer accepts and an account that is not a member of the machine's
workspace each get their own sentence. The commands that work only beside the server
(`podium vault`, `podium auth mint-session`, `sessions`, `revoke-sessions`, `recovery-link`)
say so in one line.

## Update channels

`podium update` self-updates the headless bundle in place (download → verify signature →
atomic swap → "restart podium to apply"). It follows the `updateChannel` in
`~/.podium/config.json`:

- **`stable`** (default) — tracks the `latest` GitHub release.
- **`edge`** — tracks the rolling `edge` prerelease.

Switch channels by setting `updateChannel` in `~/.podium/config.json`, or install the edge
channel directly:

```bash
curl -fsSL https://podium.do/install.sh | sh -s -- --channel edge
```

(The `PODIUM_UPDATE_CHANNEL` env var overrides the config for a single `podium update` run.)

## Desktop app auto-update

The bundled **desktop** app (Tauri) uses the same persisted `updateChannel`: stable reads the
latest stable manifest and edge reads the rolling edge manifest. Release builds check and apply
updates on their own. Debug/`tauri dev` builds do not use the production updater. Desktop
artifacts are promoted explicitly rather than built on every push; see
[Desktop releases](desktop-releases.md).

## Running the daemon under a dedicated account

The service that `--join` installs already starts at boot and keeps running with nobody logged
in, because the installer turns on lingering for the account. To keep agents out of your own
account as well, give Podium an account of its own and join from there.

There is no system-wide unit in `/etc/systemd/system`. `podium status`, `podium restart`,
`podium logs` and updates all manage the account's own `podium.service`, and would not see one.

1. As an administrator, install the prerequisites, because the new account has no `sudo`. On
   Debian or Ubuntu:

   ```bash
   sudo apt-get install -y ca-certificates curl openssl tar gzip coreutils git dbus-user-session
   ```

2. Create the account and let its services run without a login:

   ```bash
   sudo useradd --create-home --shell /bin/bash podium
   sudo loginctl enable-linger podium
   ```

3. Open a shell as that account, and tell it where its service manager is (`sudo` does not):

   ```bash
   sudo -iu podium
   export XDG_RUNTIME_DIR=/run/user/$(id -u)
   ```

4. In that shell, paste the command from **Settings → Machines → Add machine**. It should
   report that the daemon was started as a systemd service.

To check on it later, repeat step 3 and run `podium status`, `podium logs` or `podium restart`.

Agents on this machine run as `podium`: their sign-ins and repositories live in `/home/podium`,
and they can reach only what that account can.

**If you installed the old system-wide unit** (`/etc/systemd/system/podium-daemon.service`),
remove it before joining:

```bash
sudo systemctl disable --now podium-daemon
sudo rm /etc/systemd/system/podium-daemon.service
sudo systemctl daemon-reload
```

Skip `useradd` if the `podium` account already exists, but make sure it has a home directory it
can write to. The old daemon kept its identity in `/var/lib/podium`, so the machine joins as a
new one; remove the old entry under **Settings → Machines**.

## Troubleshooting

- **`podium: command not found` right after install.** The binary symlinks into `~/.local/bin`,
  and the installer persists that directory on `PATH` for *future* shells — the shell you ran the
  installer in is unchanged. Open a new login shell, or run `export PATH="$HOME/.local/bin:$PATH"`
  once. If it is still missing in a new shell, your shell reads a startup file the installer did
  not touch (see [`PATH` persistence](#path-persistence)); add the line there yourself.
- **Prerequisite bootstrap fails.** The installer can use apt, apk, dnf, yum, zypper, or pacman
  and runs unattended as root or through passwordless `sudo`. On another distro, install
  `ca-certificates`, `curl` (or `wget`), `openssl`, `tar`, `gzip`, and `coreutils`, then re-run
  the command. `git` and `bash` are needed only by the agent installers, which run after the
  handoff and report their own failures.
- **`the installed binary could not be run`.** The bundle unpacked but will not execute — most
  often `/tmp` or `~/.local/share` mounted `noexec`. Nothing was configured. Remount, then run
  the `install-finish` command the installer prints to finish without re-downloading.
- **No systemd on the box.** In `--join` mode Podium starts a detached daemon and records its
  PID/status itself. Use `podium status` and `podium stop` to inspect or stop it.
- **Daemon can't reach the server.** A daemon dials the server's URL over the tailnet. If the
  server's port isn't reachable on the tailnet interface, either bind the server to the tailnet
  address (or `0.0.0.0`), or put the server's `/daemon` WebSocket behind your reverse proxy so
  the daemon's `wss://…/daemon` URL resolves.
- **"This machine cannot start sessions."** The daemon is connected but found no podium-host,
  the program that keeps sessions running across daemon restarts. Podium starts no agent,
  shell or login session without it. Reinstall Podium on the machine, or make a C compiler
  available so podium-host can be built, then restart the daemon.

## Keeping a Mac awake while agents work

**Settings → Machines → Sleep → Keep Macs awake while agents work** is off by default and applies
to every Mac in the workspace. While an agent is working, the Mac's daemon runs macOS's own
`caffeinate`, so the Mac does not go to sleep when nobody is using it. The display still turns off.

The same switch is in the panel that opens from a Mac's name in the top bar. The panel also says what
that Mac is doing now, and why it may sleep although an agent is working. In the top bar a cup beside
the name means the Mac is being kept awake; an amber cup means it may sleep under a working agent.

The Mac is allowed to sleep again when any of these is true:

- No agent has worked for about two minutes. An agent waiting for your answer is not working.
- It runs on battery. **Also on battery** allows that down to a charge you choose (40% by default).
- The power source cannot be read, or macOS reports critical heat.
- The only working agents have been in the same turn for longer than the limit (8 hours by
  default), which is taken for a stuck agent.

Each `caffeinate` ends by itself after two minutes unless the daemon renews it, and ends with the
daemon, so a crash cannot leave the Mac awake. `pmset -g assertions` shows it while it runs.

**Closing the lid is different.** macOS puts a MacBook to sleep when its lid closes, and
`caffeinate` does not reliably stop that, even on AC power. Keep the lid open, or attach power and
an external display.

### Staying awake with the lid closed (not recommended)

**Stay awake with the lid closed** and, under it, **Also on battery with the lid closed** are both
off by default. **Neither has been tested with a lid actually closed.** They may not keep the Mac
awake, and the Mac may not go to sleep again afterwards. Never put a Mac in a bag with them on.

They use an undocumented macOS switch, set by a small watchdog process (`podium-host lid-hold`). It
starts only while every rule above allows it, the lid is open, and nothing else has already turned
lid sleep off. It clears the switch when:

- no agent has worked for about 90 seconds, or the daemon stops, crashes or hangs;
- macOS reports serious heat, or the heat, power source or lid cannot be read;
- the lid has been closed for the limit (4 hours by default);
- the Mac is unplugged. With the battery setting, instead below 50% charge or after 1 hour with the
  lid closed on battery, both adjustable. That setting also needs **Also on battery**.

If the watchdog itself is killed, the daemon clears the switch, at once or at its next start. The
switch is one for the whole Mac, so clearing it also ends the hold of another app that set it after
Podium did. A restart of the Mac always clears it.

## A machine's temperature

The panel that opens from a machine's name in the top bar, and the phone's Pulse screen, show the
temperature of its hottest processor sensor and whether it is safe, running hot or dangerous. The top
bar shows it only when it is not safe. On a Mac the verdict is macOS's own; elsewhere it is the distance
to the sensor's critical limit. A machine that reports no sensor, as many virtual servers do, shows nothing.

## Known limitations

- **Windows preview starts no sessions.** podium-host does not run on Windows yet, and Podium
  refuses to start any session on a machine without it (decided 2026-09-23). A Windows daemon
  still pairs, reports its inventory and credentials, and shows the "This machine cannot start
  sessions" warning, but every agent, shell and login session is refused until podium-host
  exists for Windows.
