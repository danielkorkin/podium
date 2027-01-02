# Architecture

Podium is a Bun-workspace monorepo. Design rationale lives in
`docs/internal/superpowers/specs/2026-06-01-monorepo-design.md`; this file is the day-to-day map.

## Runtime topology

- **`apps/server`** — API / web backend (Hono + tRPC). Can run apart from dev machines.
  A self-hosted server is one service with one public port that supervises three child
  processes: the *background worker* (jobs and housekeeping), the *Sync child* (`/feed`) and
  the *machine child* (daemon links and live sessions). See
  [configuration](docs/configuration.md#podium_server_roles--the-parts-one-server-process-runs).
- **`apps/daemon`** — installed on each dev machine; wraps agent CLIs and streams PTYs.
- **`apps/cli`** — the `podium` command: setup, lifecycle, updates and `podium issue`.
- **`apps/web`** — responsive web UI (mobile-first), talks to the server.
- **`apps/desktop`** — the Tauri shell around the web UI.
- **`apps/mobile`** — the phone app (Expo / React Native), also served as a web app at `/mobile`.

## Packages

`@podium/harness` and `@podium/pty` are the node-side agent host libraries;
`@podium/terminal-client` is browser-side. They meet through `@podium/protocol`,
keeping CLI variance, PTY mechanics, and browser DOM code in separate packages.

## Dependency direction

<!-- BEGIN GENERATED: layer diagram (scripts/render-layer-diagram.ts) -->

Imports point DOWN the layer order. A same-layer edge is not implicit — it must be
declared. An upward edge is a violation, and so is a dependency outside a workspace’s
declared closed set.

```
L0 — model
  @podium/logger                neutral
                                deps: nothing — this is the leaf
  @podium/model                 browser-safe
                                deps: nothing — this is the leaf

L1 — wire / commands / contracts
  @podium/api-types             browser-safe
                                deps: @podium/model, @podium/protocol
  @podium/blob-store            node-only
                                deps: @podium/model
  @podium/commands              browser-safe
                                deps: @podium/model, @podium/protocol
  @podium/identity-oauth        node-only, host capability — importable only by @podium/identity
                                deps: nothing — this is the leaf
  @podium/issue-client          node-only
                                deps: @podium/commands, @podium/model, @podium/protocol
  @podium/mobx-helpers          browser-safe
                                deps: anything below its layer
  @podium/protocol              browser-safe
                                deps: @podium/model

L2 — kernels / ports
  @podium/harness               neutral, host capability — importable only by @podium/cli, @podium/daemon, @podium/mobile, scripts/
                                deps: @podium/commands, @podium/logger, @podium/model, @podium/protocol, @podium/runtime
  @podium/identity              node-only
                                deps: @podium/identity-oauth, @podium/model
  @podium/pty                   node-only, host capability — importable only by @podium/daemon, scripts/
                                deps: @podium/logger, @podium/model, @podium/protocol, @podium/runtime
  @podium/runtime               neutral
                                deps: @podium/logger, @podium/model, @podium/protocol
  @podium/sync                  neutral
                                deps: @podium/blob-store, @podium/commands, @podium/logger, @podium/model, @podium/protocol, @podium/runtime
  @podium/telemetry             neutral
                                deps: @podium/model, @podium/protocol, @podium/runtime
  @podium/terminal-client       browser-safe
                                deps: anything below its layer

L3 — features / adapters
  @podium/client-core           browser-safe
                                deps: anything below its layer
  @podium/client-graph          browser-safe
                                deps: @podium/client-core, @podium/harness, @podium/logger, @podium/mobx-helpers, @podium/model, @podium/protocol, @podium/runtime, @podium/sync
  @podium/terminal-client-react browser-safe
                                deps: anything below its layer
  @podium/working-mark          browser-safe
                                deps: nothing — this is the leaf

L4 — app composition roots
  @podium/cli                   node-only
                                deps: anything below its layer
  @podium/daemon                node-only
                                deps: anything below its layer
  @podium/desktop               browser-safe
                                deps: anything below its layer
  @podium/mobile                browser-safe
                                deps: anything below its layer
  @podium/server                node-only, role-tiered
                                deps: anything below its layer
  @podium/web                   browser-safe
                                deps: anything below its layer

L5 — build / compose tier
  scripts/                      node-only
                                deps: anything below its layer

```

**Declared same-layer edges** — the only legal sideways imports:

- `@podium/api-types → @podium/protocol`
- `@podium/client-graph → @podium/client-core`
- `@podium/commands → @podium/protocol`
- `@podium/harness → @podium/runtime`
- `@podium/issue-client → @podium/commands`
- `@podium/issue-client → @podium/protocol`
- `@podium/pty → @podium/runtime`
- `@podium/sync → @podium/runtime`
- `@podium/telemetry → @podium/runtime`
- `@podium/terminal-client → @podium/harness`
- `@podium/terminal-client-react → @podium/client-core`

**Declared type-only same-layer edges** — erased at build, so no runtime edge:

- `@podium/web ⇢ @podium/server` (`import type` only; a runtime import is refused)

_Generated from `scripts/architecture-manifest.ts` — the same manifest `bun run lint:architecture` reads. Edit the manifest, then run `bun run docs:layers`._

<!-- END GENERATED: layer diagram -->

The block above is GENERATED, and that is the point rather than a convenience:
before POD-335 this section was hand-written prose beside a lint that enforced
something else, and it had drifted — it still called `@podium/protocol` a leaf,
which stopped being true when POD-300 moved the entity schemas down to
`@podium/model`. `bun run docs:layers:check` fails when it is stale, so the
diagram and the gate cannot disagree again. Edit
`scripts/architecture-manifest.ts`, then run `bun run docs:layers`.

Enforced by `bun run lint:architecture` (`scripts/check-boundaries.ts`) at ERROR
level with no allowlist. The rule-by-rule retirement table, and the guardrails
that have no legacy predecessor, are in
[docs/gates/pod-335-boundary-lint-end-state.md](docs/gates/pod-335-boundary-lint-end-state.md).

### Server role tiers: core → hub → cloud

One server codebase, composed by role (`docs/offline-sync-architecture.md` §4). Inside
`apps/server/src` the grouping is by directory, declared in `src/roles.ts`:

- **core** — everything a single-user node needs (store, registry/relay, sessions, sync
  incl. *dialing* an upstream hub, search, web-serving, transcripts, issues, login auth).
  Everything outside `src/hub/` is core.
- **hub** (`src/hub/`) — only for the rendezvous role: inbound daemon pairing, fleet admin,
  join-command minting. May import core freely; **core never imports hub**. The composition
  roots (`index.ts`, `server.ts`, `live/live-composition.ts`, `router.ts`) and test files are
  the declared exemptions — they activate hub surfaces per the runtime role config
  (`startServer({ role })`; default: hub on).
- **cloud** — the private SaaS module (tenancy, billing, managed agents). Lives in a
  separate repo; **nothing in this repo imports it** (`cloud/` paths are banned outright).
  It composes in at build time through the plugin seam: `startServer({ plugins })` with
  `PodiumPlugin.register({ hono, modules, bus, config, role })` (`src/plugins.ts`) — route
  registration plus typed access to the composed modules; the OSS build ships no plugins.

Enforced by `bun run lint:boundaries` (`scripts/check-boundaries.ts`, rule 6) and the
server's own `src/hub/import-boundary.test.ts`, both reading the `src/roles.ts` manifest.

## What goes where

| Working on… | Lives in… |
|-------------|-----------|
| PTY spawn, attach, resize, kill (podium-host durable hosts) | `@podium/pty` |
| Harness / recent-conversation / project / worktree discovery | `@podium/harness` (used by `apps/daemon`) |
| Agent state detection (provider interface, reducer, per-agent providers) | `@podium/harness` `src/agent-state/`; HTTP hook ingest + spawn injection in `apps/daemon` |
| Browser↔server message types (input, output frame, resize, takeover, transcript) | `@podium/protocol` |
| xterm.js, mobile key toolbar, touch/scroll policy, reconnect | `@podium/terminal-client` |
| Pure domain logic (issue stage machine, authz, snooze/defer, worktree/machine identity, session dedup + priority) | `@podium/model` |
| Versioned command contracts (policy, exposure, offline class, redaction, ownership/attribution declarations); no feature handlers | `@podium/commands` |
| Command handlers and transport derivation | Feature-owned `apps/server/src/modules/*/registry.ts` + `trpc.ts`, joined at the server composition root |
| Node-runtime plumbing (config, sqlite shims, git identity, connectivity, auth-store, …) | `@podium/runtime` |
| tRPC routers, auth, persistence, conversation index, daemon fan-out | `apps/server` |
| Typed in-process event bus (module→module signals) | `apps/server` `src/modules/bus.ts` |
| THE write funnel — authorize → repo write → oplog append → broadcast; owns the metadata oplog | `apps/server` `src/modules/funnel.ts` (every publish pipeline ends here; issue mutations enter via `funnel.run`) |
| Wire message sync-class taxonomy (durable / live / command / bulk; total over Client/Server/Control/DaemonMessage) | `@podium/protocol` `src/messages/message-class.ts` |
| Session lifecycle, PTY frame relay, client/daemon ws data planes, queued sends, coalesced broadcast | `apps/server` `src/modules/sessions/` |
| Daemon sockets/pairing/auth, machine admin + routing; daemon request/response plumbing | `apps/server` `src/modules/machines/` (`service.ts`, `rpc.ts`) |
| The issue tracker itself (`IssueService`: CRUD + stage machine, reads/reports, archive/drafts, mail, git workflow + assistant) | `apps/server` `src/modules/issues/service/` (seam-per-file class chain) |
| Issue wire publishing, hub-issue mirror + write forwarding, daemon relay gate, in-process issue command surface (router-equal authz) | `apps/server` `src/modules/issues/` |
| Personal memory: conversation registry, transcript lake/mirror, transcript index, subagent evidence repair, and scoped omni-search | `apps/server` `src/modules/memory/` (wire-only conversation procedures remain in `src/modules/conversations/`) |
| Host health, auto-hibernate, memory breakdown | `apps/server` `src/modules/hosts/` |
| Attention notifications (ntfy/in-app) | `apps/server` `src/modules/notify/` |
| Settings, model catalog | `apps/server` `src/modules/settings/` |
| Hub-only modules (inbound daemon pairing, join command) + the core/hub/cloud role manifest | `apps/server` `src/hub/`, `src/roles.ts` |
| Cloud/private extension seam (`PodiumPlugin`: Hono route registration + module/bus access) | `apps/server` `src/plugins.ts` (composed via `startServer({ plugins })`) |
| Module composition (acyclic, dependency order generated from imports; memory precedes transcript RPC and sessions, with issues and application orchestrators later) + the facade older callers hold | `apps/server` `src/live/relay.ts` (`SessionRegistry`; router procs use the typed `ctx.modules` seam instead) |
| Changing a conversation's agent or model (`session.switch-agent`) | `apps/server` `src/modules/sessions/session-switch-agent-*.ts`; the composer's wording in `@podium/client-core` `src/values/agent-switch.ts` |
| Away mode and its overseer | `apps/server` `src/modules/away/` |
| Credentials: vault, sharing, sign-in, use by sessions | `apps/server` `src/modules/credentials/`; types in `@podium/model` `src/credentials/` |
| Agents Podium installs itself | `managedInstall` in each adapter of `@podium/harness`; `apps/daemon` `src/installs/` |
| GitHub: reading through the machine's `gh`, creating pull requests, auto-fix | `apps/daemon` `src/github-read.ts`, `src/machine-commands/issue-git.ts`, `src/git-watch/pulls.ts`; `apps/server` `src/modules/issues/pull-auto-fix.ts` |
| Live previews: ports, relay, listener | `apps/daemon` `src/preview-ports/`, `src/preview-relay/`; `apps/server` `src/modules/preview/` |
| Project commands, agent rules, checkpoints, skills | `apps/daemon` `src/project-commands/`, `src/project-rules/`, `src/checkpoints/`, `src/skills/` |
| Machine temperature and keep-awake | `apps/daemon` `src/host-temperature.ts`, `src/keep-awake/` |
| React screens, command-center grid, modes | `apps/web` |
| Per-machine agent lifecycle + discovery orchestration | `apps/daemon` |
| Shared TS config | `tooling/tsconfig` |
| Design/architecture docs | `docs/` |

### Command surface

Most mutation families are derived from `@podium/commands` contracts into the server's
tRPC surface; feature handlers stay with their modules. For the session `CommandDef` family,
the source gate requires both `visibility` and `exposure` declarations. Their runtime
accessors default closed, to `personal` and served-nowhere.

`docs/gates/pod-424-phase-3-exit-gate.md` records how far this was at the Phase-3 exit. It
describes the tree of that time, before accounts for several people shipped in 0.4.0.

## Growth path (not yet scaffolded)

- Cloud-sandbox orchestrator service.
- `@podium/ui` — shared design system once web + native both consume it.
- `@podium/conversation-index` — hybrid search over indexed sessions.

## Toolchain

Bun (package manager / task runner / bundler / **runtime** — `server`/`daemon` run on Bun from
source via the `@podium/source` condition and agent PTYs use `Bun.Terminal`) · TypeScript ESM-only ·
Biome (lint+format) · Vitest · tsup (library builds) · Changesets
(releases). Cross-workspace tasks run via `bun run --filter`.
