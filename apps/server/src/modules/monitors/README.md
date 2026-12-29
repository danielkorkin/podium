# Monitors

A monitor is a row of `subscriptions`: who is told (`subscriber`), of which `event`, about what
(`source`), with an optional `filter`, end, grouping time, wake and note. `podium monitor` and
`podium issue subscription` write the same rows.

| File | What it does |
| --- | --- |
| `packages/model/src/monitors/catalogue.ts` | Every event, once: its sources, filters and text. The help, the checks, the matching and the app read it. |
| `occurrence.ts` | What a source reports (`MonitorOccurrence`) and what a source is (`MonitorSource`). |
| `sources/` | One file for each family of events. |
| `command-job.ts`, `command-run.ts` | The runs of command monitors: `monitors.command` plans one monitor's, and the machine command `monitor.run` is one of them. |
| `reactions.ts` | The saved records that sources report, and what a session's exit, restart or deletion does to its monitors. |
| `add.ts`, `rights.ts` | What may be added, and who may watch what. Rights are asked again before a notice is sent. |
| `engine.ts` | Matches occurrences to monitors and saves one `monitor_notices` row for each pair. |
| `delivery.ts`, `delivery-job.ts` | `monitors.deliver`, one job for each subscriber: sends what is due as one message, then prunes notices and removes monitors that are over. |

## Adding a family

A new family is **catalogue entries and one file in `sources/`**. Nothing else in this folder
changes, except a reaction's declaration when the family reads saved records. The commands do not
change.

1. In the catalogue, add the family's name to `MonitorFamily` and its events to `MONITOR_EVENTS`.
   - `sources` are the `--on` kinds the event takes; `['none']` for one about no subject.
   - A filter is a `fact` (the default: compared with the occurrence's fact of that name) or a
     `setting` (`use: 'setting'`: only your source reads it, such as `every` or `command`).
     `required`, `format` and `values` are checked when the monitor is added, and `minEveryMs` is
     the smallest `every`. The CLI's `--every 30m` is `--where every=30m`.
     A setting may have a `default`, which `monitorSetting` reads, and a duration a `minMs`.
   - `text(facts)` is the notice's one line. Facts may be other people's words; the engine cleans
     the finished line.
2. Write `sources/<family>.ts`, which exports a `MonitorSource`, and add it to `MONITOR_SOURCES`
   in `sources/index.ts`.

A source learns that something happened in one of four ways:

- **From the event log.** `fromLog(event)` maps a `podium_events` row. It is pure; the steward
  reads the log. See `sources/issue.ts`.
- **From a saved record.** The source file exports a function that reads the occurrence from the
  record, and `reactions.ts` declares the reaction that calls it: a rule of the repository lets only
  a module's `reactions.ts` name the tables. See `startedOf` in `sources/session.ts`. Run
  `bun --conditions=@podium/source scripts/reactions-ledger.ts --write` afterwards.
- **From a write to a table no record is built from.** The repository method that changes the row
  saves a job in its transaction, one row for each occurrence, and the job raises it. See
  `git-job-refs.ts` and `git-jobs.ts`, for branch tips and locks. A machine's report does the same
  where it is applied: `pullReported` in `watched-pulls.ts`.
- **From a clock or a machine.** `started(store, monitor)` runs in the transaction that adds or
  resumes a monitor, and when its exited session runs again: schedule your job there, keyed by the
  monitor's id. It can be called while the job is already scheduled. When the job runs it first asks
  `services.monitors.engine.active(monitorId)`. With no answer the monitor is gone, off or over, or
  its session exited: the job ends, and does not raise what it missed later. With one, it raises and
  schedules its next run. There is no "stopped" call for that reason. A new job kind is loaded in
  `job-kinds.ts` here, and needs a case in `IMPLIED_JOB_CASES`
  (`store/workspace-package.ts`) that schedules it from `subscriptions`, or a workspace that moves to
  another server loses its timers.

What an occurrence must say:

- `key` names this occurrence for ever. The same thing reported again has the same key, and is told
  once; the next one has another. A timer uses its due time, a log row its id.
- One subject: `sessionId`, `issueId`, or `places` (a repo id, machine id, or the credential or
  account id of a plan). For events about a place, set `ownerUserId` when they are one person's
  work, so that `mine` matches.
- `monitorId` when only one monitor asked for it (a timer, a command). Sources are not matched then.
- `causedBySessionId` when a session did it; that session is not told.

Grouping, waking, the brakes, expiry, `once` and the message are the engine's. A source never sends.

A source that turns its monitor off by itself raises one last occurrence whose key starts with
`PAUSED_OCCURRENCE`, before it does so: the notice is sent though the monitor is off, and it is not
the one a `once` monitor waits for.

## Command monitors

`command.changed`, `command.failed` and `command.matched` run a shell line on a machine
(`sources/command.ts`).

- **The content is fixed when the monitor is added.** Machine, folder, command and interval go into
  `monitor_commands`; nothing changes them, and a change is a new monitor.
- **The person approves exactly that content**, by its SHA-256, in `monitor_command_approvals`. The
  monitor's job files the request from the row; `approvals.request` refuses this operation from an
  agent. Only the owner of the monitor's session can approve, signed in as themselves (`personOf`): no
  admin for another member, and no agent, the away-mode overseer included. A scope that lets an
  agent act for its person must keep failing `personOf`. The person must have `use` on the machine
  when they approve and at every run.
- **The approval is asked for twice**: when a run is planned, and again when it is handed to the
  machine, where the body is built from the row.
- **Limits**: 60 seconds or more from the end of a run to the next, 60 seconds for a run, 16 KB of
  output kept, one run at a time for a monitor and five on a machine. After five failures in a row
  the monitor is paused and says so. A machine that is offline or was cut off is not a failure.
- **Output is data.** A notice quotes one cleaned line of it; `podium monitor show` has the rest.
- They belong to sessions only: a task can pass to another person, and the output must not.
- **The person can take an approval back**: `podium monitor revoke <id>` (`issues.monitorRevoke`), signed
  in as themselves like the approval. In one transaction the approval goes, and every monitor of theirs
  that runs that content is paused and its run stopped. Turned on again, a monitor asks again. An
  approval outlives its monitors: revoke it before the last one is removed.
- **A script is not part of the content.** If the command runs one, later changes to it run without a
  new approval, and the request says so.

## Parked, exited and deleted subscribers

| The subscribing session | Its monitors |
| --- | --- |
| is parked (`hibernated`) | stay on; `--wake` starts it, and other notices wait for its next turn |
| exited | save nothing and run no timer; the rows stay, and an end time still ends them |
| runs again | are on again, from now: what happened meanwhile is not told |
| is deleted | are removed |
| was an overseer whose run ended, or that was replaced in its run | are removed by the away watch (`modules/away/away-mode.ts`) |

## Rights

- `mine` is a person's own work. A person may watch it. An agent may only while it is the person's
  away-mode overseer: `overseerMayWatchAll` in `rights.ts` says so by the rule of its other rights
  (`modules/away/oversight.ts`). They end when away mode is turned off, before the run does.
- `repo`, `machine` and `plan` are the ones the subscriber itself uses.
- A session on no credential uses the machine's own sign-in, named by `login-ref.ts`. Only the
  machine's custodian may watch that plan.
- An agent's `issue` and `session` sources must be in its subtree when it adds the monitor, unless it
  confirmed `--outside-scope`. That is asked only then, on purpose: a task or session that later moves
  out of the subtree is still watched, since every member may read every task.
- Session events reach only the session's owner. An occurrence that names a session with no known
  owner is told to nobody.

## Plans and machines

`plan.*` and `machine.*` (`sources/limits.ts`, `sources/limits-job.ts`) have one job for each monitor.
It looks at what is saved, keeps in its payload what is going on now, and tells when that begins or
ends.

- A plan is told of to its owner only, not to a person it was shared with. `mine` means the person's
  own credentials and the machines in their custody, not machines shared with them.
- Plans are read from the quota the machines report, so news is as old as the last report. A reset is
  known by its time. A reading that failed or is missing changes nothing.
- `machine.offline` needs two minutes without a connection. A machine that was offline before the
  monitor was added is not told of, but its return is.
- `machine.low` asks the machine, as nothing saves its disk or memory: one `monitors.machine-levels`
  job for each machine, whatever the number of monitors, every five minutes. It tells after two low
  answers in a row. A Mac's memory is left out: its reading always looks full.
- A cloud machine that sleeps on purpose is neither offline nor low.

## The git family

- `branch.moved` follows the branches that open tasks land on (`git_ref_tips`), and no other. A branch
  belongs to one machine's checkout: only subscribers in that repository on that machine are told, so
  the source names the monitors itself. Who moved it is not known, so an agent also hears of its own.
- `issue.landed` is a merge by Podium (`landedAt`). A merge made with git alone shows as
  `branch.moved`. A task is stamped once, so a second landing after a reopen is not told.
- `issue.tests` is a run by Podium (`podium issue test`), not a command an agent ran in its shell. The
  session that asked for the run is told too. Two runs of a task that end before the first is read
  are told as the last one.
- `lock.freed` is told when nobody holds the lock and no running session waits for it: after a
  release, an ended session or a lease that ran out. The monitor must name the lock (`--where
  lock=merge:main`), so it teaches nobody the name of another member's lock.
- A tip or a lock saves a job only while a monitor watches (`watchesBranches`, `watchesLocks`).
- `pr.changed` and `ci.changed` are about the pull request a task links to. Podium holds no GitHub
  credential: the task's machine looks once a minute with its own `gh` (`apps/daemon/src/git-watch/pulls.ts`),
  the same look that auto-fix uses, and only while a monitor that is on needs it (`watched-pulls.ts`).
  - `opened` is the link itself, saved when Podium opened the pull request, so it costs no look. One
    that an agent opened with `gh` in its shell is linked to no task, and nothing is told.
  - Only an open task's pull request is looked at. When the task is closed within the minute after a
    merge, the merge is not told.
  - What was so before the first monitor began to ask is not told: the report says since when it is so.
    A daemon that does not say (`stands` is absent) is believed, and its end is `ended`: it cannot tell
    merged from closed.
  - Reviews, comments and new commits are not events.

## What it does not do

- The steward reads the log, so its events stop while `settings.steward.enabled` is off, and it skips
  the turn events of a session that has already stopped.
- The steward's built-in notices (a child closed, a blocker closed, …) are not monitors and keep
  their own once-a-day rule.
