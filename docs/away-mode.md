# Away mode

Away mode lets your agents work on while nobody is there to answer them. Podium answers their simple
prompts, and an agent called the **Overseer** looks after the rest. It is personal, acts only on your
own sessions, and uses tokens for as long as it is on.

## Leave and come back

Open **Overseer** in the sidebar, directly under **New task**, and press **I’m leaving**. Before you go
you can write what matters this time, change who decides what, and set a time at which away mode ends.
What you choose there holds for this time only.

You can also turn it on with the switch in Settings → Overseer, with “Turn on away mode” in the command
palette, or in a terminal:

```
podium away on --until 18:00 --instructions "finish open work first" --policy offers=hold
```

You are back when you press **I’m back**, on the Overseer page or in the bar at the bottom of the
window, or run `podium away off`.

**The end time.** Without one, away mode stays on until you turn it off. With one it ends by itself,
back or not: from that moment nothing more is accepted and the Overseer has no rights. On the page you
give a time of day; `--until` also takes `3h` or a date and time, at most 30 days ahead.
`podium away on --until none` takes the end away.

## Who answers a prompt

Every 15 seconds Podium looks at what waits in your sessions, prompts and offers from before you left
included. For each kind you choose: Podium **accepts** the recommended option, the Overseer
**decides**, or it is **held** for you.

| Kind | Unless you change it | What accepting means |
|---|---|---|
| Questions | Accept | The option marked “(Recommended)”, or the first one |
| Plans | Accept | The plan is approved |
| Tool permissions | Accept | A command Podium knows to be harmless is allowed once, never for good |
| Other offers | Accept | The first button that needs no text from you |
| **Hard to undo**: a permission, an offer or a question that merges, pushes, publishes, deploys or deletes | Overseer decides | The same, with nobody looking |

- **When two kinds apply, the more careful choice counts.** A permission to push is a tool permission
  and hard to undo. A question counts by its own words and those of the answer that would be taken. A plan
  is judged only as a plan, whatever it does: its long text would nearly always match. Hold plans if
  you want to see them.
- **Payments and sign-ins always wait for you**, whatever you choose.
- **What has nothing to accept**, such as a question without options, goes to the Overseer, unless you
  hold that kind.
- **What the Overseer leaves undecided is held.** It is reminded after 10 minutes and has 10 more.
  Nothing is accepted because time ran out.
- **A prompt that only the session's terminal can answer is held**, whatever you chose. The card then
  offers no answers, only **Answer in terminal** (**Open session** on the phone, or for a session without a
  terminal). See [Claude Code in a terminal](#claude-code-in-a-terminal).

Nobody answers the menu of a used-up plan (the session waits for the reset), a Concertmaster's
questions, or Podium's own requests for your approval.

Answers are recorded as Podium's or the Overseer's, never as yours. An agent that needs your own word
may still refuse.

### Podium accepts the commands it knows

Podium accepts a shell command when it can read all of it and knows every part to be harmless:

- reading and searching files, and git commands that only read, start a branch or make a local commit;
- the project's own tests, builds and linters by their usual names (`npm test`, `bun run build`,
  `npm run test:unit`, `make`); any other script gets a look;
- making, copying and moving single files inside the session's folder, or into the system's temporary
  folder.

The list is short on purpose, and so are the options it knows. The rest goes by your choice for steps that
are hard to undo: `git push`, `rm`, a script called directly (`./nightly.sh`), a new package, a download, a
program or option Podium does not know, a loop, or one command that writes a file and also runs the
project's code. So does anything that asks to run outside the agent's sandbox, writes outside the folder or
reads a secret such as `.env` or `~/.ssh`, and an agent's own search tool when it is not limited to code
(it looks into hidden files too). Asking about a harmless command costs one look: expect that for
about half of them.

A change to an agent's settings, hooks or MCP servers, to git's hooks or to a shell's start files is
hard to undo with any tool, because it would last beyond that one call.

**A script or a test may still do more than its name says**, and a link inside the folder can lead out of
it. If your project has such, let the Overseer decide tool permissions, or hold them.

Lasting choices are in Settings → Overseer, or `podium away policy permissions=overseer`.

### Claude Code in a terminal

Podium answers the tool permissions of a Claude Code session in a terminal through Claude Code's own
permission hook; it presses no keys. The prompt stays on screen meanwhile, and whoever answers first
decides. An answer is for that one call: it never adds a rule and never changes the command.

These wait in the terminal, and are held for you:

- a permission asked **before you left**, or by a session **started before Podium was updated**;
- one that was waiting when Podium **restarted on that machine**, or that waited for a week;
- the tool permissions of Codex and other agents in a terminal.

When you are back, or your end time passes, Podium stops deciding at once: what still waits is left to
the terminal. A prompt answered in the terminal leaves the list, and the log says so.

Podium gives no answer when it cannot reach its server. Nothing is allowed because something failed.

## What the Overseer does

It hears when a session of yours finishes, fails, waits, ends or goes silent for 20 minutes, when nobody
works any more, when a task reaches review, and when a plan is used up or a machine is offline. It reads
the session, tells the agent the next step, or gives it other work. When agents run out of work it
starts ready tasks assigned to you. After two messages that an agent did nothing about, Podium refuses a
third.

It runs your default agent, but it is not a task: it has no number and is not in your task list or counts. Each time away gets a new
Overseer, which is given your standing instructions (Settings → Overseer), those for this time, and what
the last one left. If it ends, Podium starts another, three in all. It keeps its agent and model for that
time, and it never starts in a cloud sandbox or starts agents in the cloud: with only cloud machines
connected there is no Overseer, and what it would decide is held.

Change your instructions, who decides, or the end while you are away, on the page or with
`podium away on --instructions "…"`, and Podium tells the Overseer the new ones in full within 15
seconds. They replace the old ones. Who decides applies at once, before the Overseer has read it.

**When it hangs.** Podium watches the Overseer too. It is stuck when its last turn failed, when it asks
something Podium cannot answer, or when messages wait for it and it does nothing for 10 minutes. Podium
interrupts it once and, when that turn is over, tells it to go on. After a failed turn it is told at once;
with auto-continue on, that does it instead. If it is still stuck 2 minutes later, Podium stops it and
starts another, which counts as one of the three. A long turn that shows activity is not stuck. When its
plan is used up, Podium waits and lets it go on after the reset, without a new start. After three starts,
turn away mode off and on again: that begins a new time away, with a new Overseer.

The server enforces what it may do:

| It can | It cannot |
|---|---|
| Read, message, continue and stop your sessions | Reach another member's sessions |
| Comment on your tasks, change their stage, start them | Create, close, archive or delete a task, or accept a proposal |
| Answer the prompts left to it | Answer what is held for you, or allow a tool for good |
| Start an agent on a task that exists | Approve gated operations or commands for monitors |
| Watch all of your work | Change your settings, or act once you are back |

It is also told not to edit code, merge, push, publish or spend money itself. That is an instruction,
not a barrier: it is an agent with a terminal. Podium does refuse its own tool prompts for steps that
are hard to undo. It answers all of the Overseer's own prompts, allowed once or refused: none of them
waits for you.

Podium's own limits on agents, the Overseer included, prevent accidents. The `podium` command
refuses the switch that would let an agent act as you on the Podium that runs it. But agents run
under your account on this computer, so one that set out to get around the limits could.

## Answer without coming back

The Overseer page shows its log, the agents it watches and what waits for you. Away mode stays on while
you use it.

- **Blocked** means an agent cannot go on without you. It is in the list of what needs you, at the
  top of the sidebar and behind the bell, counts in “needs you” in the top bar, and opens the
  Overseer's page at that item.
- **Held** means a prompt is kept for you. It waits quietly.

Press an answer on the card, or write your own. An answer to a prompt goes to the agent that asked;
anything else goes to the Overseer as your words. You can also write to the Overseer in the box below
the log, and it replies in the log. What you write while away mode is off is kept for the next time. Your
words count as read only once an Overseer has them: if it ends before that, the next one gets them in
full, marked as not acted on yet.

What an Overseer itself asks is never on this list, and its open prompts are closed when it ends.

In a terminal:

```
podium away status                   whether it is on, until when, how much waits
podium away log                      what waits for you, with short ids, and what happened
podium away answer <item> "2"        an option's number, or your own words
podium away tell "leave the docs task for me"
```

An agent may read `podium away status` and nothing more.

An Overseer that was at work when Podium was updated from a version without this page goes on until your
time away ends. `podium away status` says so, and that time has no log.

### On the phone

**Overseer** is the first row of Work in the phone app. It says **Away**, or **Away until 18:00**, and
**Needs you** while something is blocked on you. Its screen puts what waits for you first: pick an
option or write your own answer, then press **Send answer**. Away mode stays on. Below it are the log
and a box to write to the Overseer. You leave and come back there too, with **I’m leaving** and
**I’m back**. Lasting choices, standing instructions and approved commands are changed in the web or
desktop app.

What is blocked on you also reaches your phone as a notification. The notification does not open the
item itself: open the app and go to **Overseer**, or tap the notice in the inbox, which opens the item.

## Notifications

While the Overseer works, the usual phone notifications about your agents, that one finished or waits
for you, are not sent, and not sent later either. Only what is blocked is: at most once every 15
minutes, with everything new in one notification. Turn that off with **Tell me when work is blocked on
me** in Settings → Overseer. If no Overseer is at work, because it has not started yet, is stuck, waits for
its plan or ended, the usual notifications come as you set them. The log then says that no Overseer works
and why, and one notification tells you, under the same switch. A stuck one that goes on by the look after it
was told to, within about 30 seconds, sends none.

The alerts an outside assistant gets about the tasks it started follow the same rule: none while the
Overseer works, and none sent later.

## The handover

When away mode ends, the Overseer loses its rights at once and is asked for a handover: what moved on,
what it decided for you and what waits for you. It has three minutes; after that Podium writes one from
the log and says so. Read it on the Overseer page, with the full log beside it, or in `podium away log`.
The last 30 times away are kept, and only you can see them.

## Approved commands

An agent, the Overseer included, can ask Podium to run a command again and again and tell it when the
result changes. It is an [agent's monitor](agents/monitors.md#commands) and has nothing to do with the
choices above: only you can approve it, also while you are away.

- You approve one machine, folder, command and interval, exactly. Any change asks again.
- If the command runs a script, later changes to that script run without asking.
- **Your approval stays until you withdraw it**, also when the agent, its monitor or your time away is
  over. A new monitor with exactly the same four then runs without asking.

See and withdraw approvals in Settings → Overseer → Approved commands. Withdrawing one pauses its
monitors.

## Related

- [When a plan is used up](everyday-tools.md#when-a-plan-is-used-up): what a waiting session does.
- [Auto-fix](github.md#auto-fix) sends failing pull request checks to the agent, whether you are away or not.
- [Keeping a Mac awake](adding-a-machine.md#keeping-a-mac-awake-while-agents-work), so agents do not
  stop when nobody uses it.
