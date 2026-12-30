# The overseer: design

Status: approved by the user on 2026-12-29. Builds on [away mode](../away-mode.md).

## What was decided by the user

1. The overseer is a unique type of agent. It is not a task, has no number, is called "Overseer"
   and has its own place in the app. Each away period gets a new session.
2. The person sets, per kind of prompt, whether Podium accepts it, the overseer decides, or it is
   held. Merges and other hard-to-undo actions go to the overseer unless changed.
3. Monitors cover sessions and tasks, time and stuck work, git, tests and CI, plan limits and
   machines, and custom commands.
4. It keeps a digest, pushes only when something is truly blocked on the person, and takes answers
   from the phone while away mode stays on.

## What is wrong today

| Today | Consequence |
|---|---|
| The overseer hears two things: a session stopped for 90 s, and a prompt with no recommended answer. | Finished work, crashes, reviews, long silent turns, limits and machines pass unseen. |
| Its rights are the subtree of its own empty task. | Every read of another session needs `--outside-scope`; watching one is refused outright (`assertSourceInSubtree`). |
| Subscription notices are sent with lifecycle `wait` to running sessions only. | A parked subscriber never hears. |
| A notice claims the fact `sub:<event>:<subject>` for 24 hours, and session facts are never retired. | The second time a session finishes in a day, its subscriber is not told. |
| Podium's own accepted answers are not listed anywhere. | The overseer has to reconstruct them for the summary. |
| An agent's wakes are limited to one per target task per 10 minutes. | The overseer cannot follow up when it should. |

## 1. Identity, life and rights

**Session role.** `sessions.role`, null or `'overseer'`. Only the server sets it, in the launch input
that away mode writes. No command and no payload can. A session with the role has no `issue_id`,
and `issueForCwd` is not consulted for it, so it never becomes part of a task.

**A run.** One row per away period, `overseer_runs`: id, person, started, ended, session, starts,
handover, handover source. Synced to its person only (`per-user-state`). At most one open run per
person, held by a unique index. The `away.watch` job keeps working from rows and drops the task.

- *Start:* turning away mode on opens the run and launches the session with: its role text, the
  person's standing instructions, the last run's handover, the policy, and the current situation.
- *Failure:* three starts in the same run, each given the log so far. Podium supervises the overseer
  (POD-247, `modules/away/supervise.ts`): one that ended is replaced; a stuck one (its turn failed, it
  asks what Podium cannot answer, or messages wait and nothing happened for ten minutes) is interrupted
  once, told to go on, and replaced when it is still stuck two minutes later. The message follows at the
  look after the interrupt ended, because the mark an interrupt leaves takes back a queued message older
  than it; what that mark took is sent again. It has auto-continue's sender, the only one besides the
  person that is typed into a terminal whose turn failed; with auto-continue on, none is sent. It is taken back once
  the overseer works again without it. Turned off and on again within one look after the third start, away
  mode begins a new run. A used-up plan takes no
  start: it waits for the reset.
- *End:* turning away mode off asks for the handover (`podium overseer handover`), waits up to three
  minutes, then closes the run and parks the session. Without one, Podium writes the handover from
  the log and marks it so.
- *History:* the last 30 runs are kept.

**Rights.** A new member of the closed `IssueScope` set, `{ kind: 'oversight', userId }`, minted live by
`capabilityForSession` from the role AND an open run. When the run ends the next call has scope
`none`, apart from writing the handover. It never comes from the stored delegation.

| May, without `--outside-scope` | May never, whatever the policy |
|---|---|
| Read the person's own sessions and the tasks the person can see | Another member's sessions |
| Message, continue and stop the person's sessions | Delete or restore anything; archive or close tasks |
| Comment on, stage and start tasks assigned to the person | Approve proposals or gated operations (`approvals`) |
| Subscribe to all of the person's work | Change preferences, the policy or its own instructions |
| Answer prompts the policy gives it | Approve a custom command |

Children it spawns get the ordinary subtree scope of their task, never `oversight`. The refusals are enforced by the
server. "Do not edit code, push or spend money" stays an instruction, because the overseer has a
shell; the guide says so plainly.

## 2. Prompt and offer policy

Personal preference `away.policy`; each kind is `accept`, `overseer` or `hold`.

| Kind | Default |
|---|---|
| Questions with options | accept |
| Plans | accept |
| Tool permissions | accept (once, never always) |
| Offers | accept |
| Hard to undo: a permission or an offer that merges, pushes, publishes, deploys or deletes | overseer |

- *Classifying.* One pure function over the action's label and prompt, or the tool and its command.
  A shell command is accepted only when every part of it is known to be harmless (POD-248); the rest
  is a word match, so it will sometimes be wrong. The unsure case counts as hard to undo; the
  cost of that error is one more look by the overseer.
- *A question without options* has nothing to accept: it goes to the overseer, which answers or holds
  it, unless the policy holds questions.
- *Payments* always wait for the person, whatever the policy; so do sign-ins, which nobody else can do.
- *Overseer decides:* it is told of the prompt with its options, and answers with
  `overseer answer` or `overseer hold`. No answer in 10 minutes: reminded once, then held. It is
  never accepted because time ran out.
- *Held* prompts become held items (section 4): they wait quietly and lead the handover.
- *Provenance.* Podium's answers stay `system:away-mode`; the overseer's are recorded as the
  overseer's session. Neither is ever recorded as the person. An agent whose rules require the
  person's own word may still refuse a merge.

## 3. Monitors

One engine for all agents, grown from event subscriptions. The table stays `subscriptions`; the
person and the CLI say "monitor". `podium issue subscription` keeps working on the same rows.

**Catalogue.** Every event is declared once, in `packages/model/src/monitors/catalogue.ts`: name,
sources, filters, one-line text, minimum interval. The CLI help, validation and the UI read it.

| Family | Events |
|---|---|
| Session | `session.finished`, `.errored`, `.waiting`, `.exited` (as today), `session.started`, `prompt.opened`, `offer.posted` |
| Task | `issue.*` as today, plus `issue.ready` and `issue.needs_human` in the catalogue |
| Time | `timer.at`, `timer.every`, `session.quiet` (working, no activity for N), `session.long_turn`, `session.no_commit`, `work.idle` (fewer than N agents working) |
| Git | `branch.moved` (from `git_ref_tips`), `issue.landed`, `issue.tests` (from `issue_test_states`), `lock.freed`, `pr.changed`, `ci.changed` |
| Limits, machines | `plan.near` (percent), `plan.reached`, `plan.reset`, `machine.offline`, `machine.online`, `machine.low` |
| Command | `command.changed`, `command.failed`, `command.matched` |

**Sources.** Today's `issue`, `session` and relationships, plus `mine` (all of the person's work; a
person or the overseer only), `repo`, `machine`, `plan` and `none`. An ordinary agent may watch its
subtree, and the repo, machine and plan its own session uses. Rights are checked again at delivery.

**New fields.** `filter` (declared per event), `once`, `expiresAt`, `groupMs`, `wake`, `note` (returned
with every notice, so the agent remembers why it asked). A session's monitors stop when it exits
and return if it is continued, without replaying what it missed; a parked session's still fire. Deleting
the session deletes them. The overseer's end for good with the run.

**Delivery.**
- A match writes a row in `monitor_notices`, unique per (monitor, occurrence). It does not use the
  24-hour fact claim. Existing nudges keep theirs.
- One job per subscriber sends what is due as ONE message, grouped over `groupMs` (default 20 s).
  `wake` monitors wake a parked session; others wait for its next turn.
- Brakes: 50 active monitors per session; above 20 notices an hour a monitor is grouped hourly and
  the message says so. An agent is not told of what it caused itself.
- Matching reads rows. Time events use due jobs, not a scan of every session. No new in-memory copy
  of a table.

**The overseer's starting set** replaces the fixed 90-second report: `session.finished`, `.errored`,
`.exited`, `.waiting` and `session.quiet` (20 min) on `mine`, `work.idle`, `issue.stage_changed:review`,
`plan.reached`, `plan.reset`, `machine.offline`. It can add and remove others. The existing check for
sessions idle with work left stays as the backstop, so a missed event cannot leave an agent idle.

**Custom commands.** The person approves the exact machine, folder, command and interval, kept by
content like project command approvals; any change needs a new approval. Nobody else can approve,
and the overseer can start only commands already approved. At least 60 s between runs, 60 s timeout,
16 KB of output kept, one run at a time per monitor, five on a machine. Output reaches the agent as
data, not instructions. Five failures in a row pause the monitor and say so.

## 4. Messages

**The log.** `overseer_entries`, synced to its person, appended through the server only:
`accepted` (written by Podium for every prompt and offer it accepts), `decided`, `moved`, `noted`,
`blocked`, `held`, `asked` (a message from the person) and `said` (the overseer's reply). An entry links to
its session or task. It is the digest, and the source of a fallback handover.

**Blocked and held items** are entries with a state: open, answered or cleared. *Blocked* means an
agent cannot go on without the person, and may push. *Held* means a prompt or finished work the policy
keeps for the person, and never pushes. The overseer may raise a held prompt to blocked when it stops
the agent's remaining work. An item carries what is needed,
why only the person can do it, suggested answers, and the prompt it stands for if there is one.
- *Push:* a new notice kind `overseer-blocked`, through the existing notices path. At most one push
  every 15 minutes; items in between are combined. Can be turned off. While an overseer works for the
  person, the ordinary phone pushes about their agents (one finished, one waits for them) are not
  sent: the overseer hears of it instead. This is decided when a push would go out, for that person
  only, and what was held is not sent later. In-app notices and unread marks stay. With no overseer
  able to work (none open, asked for its handover, stuck, without a plan or given up) the pushes go out
  as the person set them, and one log line and one notice say that none works and why.
  A monitor they set to push, and notices that are not about an agent's turn, always do.
- *Answering a prompt's item* answers that prompt as the person. Answering any other goes to the
  overseer as the person's own words. Away mode stays on either way.

**Overseer to agents.** `podium overseer tell` sends a next-turn message that wakes. The agent sees
the sender as "the overseer, for <person>, who is away", never as the person. It is exempt from the
wake cooldown, with its own brake instead: after two messages with no new activity from the target,
a third is refused until something changes. That makes today's "two messages, then stop" a rule.
A reply wakes the overseer. A message that could not be delivered is reported to it.

**All agents** gain: replies that wake a sender who asked for one, and a notice when a message fails.

## 5. Commands

```
podium away on [--until <time>] [--instructions "…"] [--policy <kind>=<choice>]… | off
podium away status | policy [<kind>=<choice>…] | log | tell "…" | answer <item> "…"
podium overseer status                      the run, policy, open items, agents at a glance
podium overseer agents [--idle|--stuck|--working]
podium overseer tell <session|task>… "…" [--expect-reply]
podium overseer prompts | answer <id> --option <n>|--text "…" | hold <id> --why "…"
podium overseer log [--since <id>] | note | decided | moved "…" [--session …] [--issue …]
podium overseer block "…" --why "…" [--option "…"]… | clear <n>
podium overseer handover --file <path|->
podium monitor events                       the catalogue, with sources and filters
podium monitor add <event> [--on mine|issue:<ref>|session:<id>|repo|machine:<name>|plan]
                   [--where key=value]… [--every 30m] [--group 2m] [--once] [--until <time>]
                   [--wake] [--note "…"]
podium monitor add command.changed --run "…" [--machine …] [--every 5m]
podium monitor list | show <id> | pause <id> | resume <id> | remove <id> | test <id>
```

Every command has `--json`. `overseer` commands act on the calling session's run, taken from the
relay and never from a flag. A person signed in to the CLI can use the ones that only read.
`podium away` is the person's; an agent may only read its status. `--until` ends the time away by
itself (`away.thisTime.until`): the overseer's rights end at that moment, and the normal end with its
handover follows.

## 6. The place in the app

The user chose option A of the concept (POD-152): a fixed Overseer row in the sidebar, directly under
New task, that opens a full page, and the same row at the top of Work on the phone. Policy choices made
while leaving apply to that run only; Settings holds the lasting ones. While the person is present, what
they write is kept as a note for the next overseer. Fixed here: the overseer's sessions are left out of the task
list, the board, search and session counts, and are never shown with a number. What is blocked on
the person shows in the one shared needs-you list (`needsYou(pool)`), behind the bell in the web and
desktop app; an item whose prompt is there already is not listed twice. The phone has no such list yet,
so its row says "Needs you". Held items show only in the place. The leaving window says which open
prompts Podium cannot answer (`podiumCanAnswer`), with a way to open each; it never stops the person. The place shows the state, what waits for you, the log, the monitors and
the agents, and lets you write to it. The transcript is one step deeper. Settings hold the policy,
standing instructions and push.

## 7. Order of work and files

| Task | Owns |
|---|---|
| POD-154 agent type | `modules/away/`, `sessions.role`, `overseer_runs`, `overseer_entries`, `oversight` scope |
| POD-155 monitor engine | `steward.ts` dispatch, `modules/monitors/`, catalogue, `podium monitor` |
| POD-156 policy | `modules/away/recommended.ts` and a new `policy.ts`, `away.*` preferences |
| POD-158 to POD-161 | one source file each under `modules/monitors/sources/`, their catalogue entries |
| POD-163 messaging | `modules/overseer/`, notice kind, `modules/messages` changes |
| POD-164 commands | `apps/cli` for `away` and `overseer` |
| POD-165, POD-166 | web place and settings, then phone |

POD-154 and POD-155 run at the same time; both add tables, so the later one rebases and creates its
migration again. Every migration is written for both chains: the Postgres baseline is frozen.
Each task follows `docs/agents/server-data.md` or `docs/agents/frontend-data.md`.

**Moving over.** A run open during the update ends as the old kind; the next is the new one. Old
"Away mode overseer" tasks stay as history. `away.enabled` keeps its meaning.

## 8. What the live run must show

On a separate instance, with agents that finish, stop with work left, ask a hard-to-undo question,
hang in a long turn and crash: each is noticed and handled within its stated time; nothing marked
hold is accepted; a held item reaches the phone and its answer reaches the agent with away mode
still on; the overseer's rights end with the run; the handover matches the log; and the overseer
appears in no task list.

## Settled while building

- `pr.changed` and `ci.changed` ship (POD-221). The task's machine reads them with its own `gh`, once a
  minute and only while a monitor needs it. Podium holds no GitHub credential.
- `machine.low` covers disk and memory (POD-160). Neither is stored, so the machine is asked every five
  minutes. A Mac's memory is left out: its reading always looks full.
- A prompt Podium cannot answer (`podiumCanAnswer`) is held without options, and its item says that only
  the session itself can answer it (`OVERSEER_ANSWER_IN_SESSION`); web and phone read
  `OverseerEntryModel.onlyInSession` (POD-247).
- An agent's `timer.every` with `--wake` has an end of at most 24 hours, set by the server, and ends with
  its task; only a person's monitor may push (POD-247).
- When an overseer ends or is replaced its open prompts are closed, and none is ever listed (POD-247).
- An `asked` entry stays open until its message is confirmed, or the first message that held it is. A new
  session of the run is given every open one (`overseer/person.ts`), none twice; one that closes puts them
  back into the note (POD-247).
- The overseer's own prompts never become items (POD-247). Podium allows them once or refuses them; one
  it cannot answer, such as a permission dialog drawn by Claude's own terminal, makes the overseer stuck.
- What the overseer was last told of the person's instructions, policy and end is kept as a digest in the
  `away.watch` job's payload, with what keeps it from working (`modules/away/watch-state.ts`). So both
  survive a restart and need no table. When the digest differs, the next look sends the new words in full.
- A message that waits for a turn to end is only in the message ledger, not in the session's queue: the
  ten silent minutes are judged from the ledger (`listOpenBoundTo`).
- The overseer's `session.launch` record publishes its role, and no client paints a launch with one.
- The overseer never starts on a cloud machine (`cloud_machines`), and may not start an agent in the
  cloud: it would keep the machine awake at a cost, or be put to sleep with it (POD-261).
- Nobody changes its agent or model, from the composer or after a used-up plan: that starts another
  session, which would have neither the role nor its rights (POD-261).
- An outside assistant's alerts are held as the person's own pushes are (POD-261).
