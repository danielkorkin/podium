# Away mode

Away mode lets your agents work on while nobody is there to answer them. Turn it on under
Settings → Agents → Session behaviour, or with “Turn on away mode” in the command palette. It stays on
until you turn it off: there, or with **I’m back** in the bar at the bottom of the window. It is
personal, and acts only on your own sessions.

## Who answers a prompt

Every 15 seconds Podium looks at your sessions, prompts and offers from before you left included. For
each kind there are three choices: Podium **accepts** the recommended option, the overseer agent
**decides**, or it **waits** for you. The defaults:

| Waiting | Who | What happens |
|---|---|---|
| A question with options | Podium | Takes the option marked “(Recommended)”, or the first one if none is marked |
| A plan | Podium | Approves it |
| A tool permission | Podium | Allows it once, never always |
| An offer's buttons | Podium | Takes the first one that needs no text from you |
| **A step that is hard to undo**: a permission or an offer that merges, pushes, publishes, deploys or deletes | Overseer | It looks at the work, then agrees, refuses or leaves it to you |
| A question without options, a form, a turn that failed | Overseer | It answers, or leaves it to you |
| **A payment or a sign-in** | You | Always waits, whatever you choose |

When a prompt is of two kinds, the more careful choice counts. Podium tells the kinds apart by their
words, so it is sometimes wrong; what it cannot read counts as hard to undo.

The overseer is reminded after 10 minutes. After 10 more, or when there is no overseer, the prompt is
held for you: it waits quietly and comes first in the handover. Nothing is accepted because time ran
out.

Podium accepts at most five prompts at a time. Its answers and the overseer's are recorded as theirs,
never as yours. An accepted offer reaches the agent as a message from `away-mode` or from the overseer,
so an agent that needs your own approval may still refuse.

Some prompts nobody answers for you:

- those that appear only in an agent's terminal, which Podium cannot press safely;
- the menu of a used-up plan: the session waits for the reset;
- a Concertmaster's questions, and Podium's own approvals of gated operations.

## The overseer

Podium starts one agent, your default one, as your overseer. It has no task of its own, so it does
not appear among your tasks or in their counts. It hears about sessions that have been stopped for 90
seconds while their task is in planning or in progress, and about the prompts it decides.
It reads them, tells the agent the next step, or works around the problem. When agents run out of work
it starts ready tasks you already accepted. One session is reported to it at most every 10 minutes, so
a session that keeps stopping does not loop. Sessions without a task get their prompts answered but
are not reported.

What it may do is enforced by the server, not only written in its instructions:

| It can | It cannot |
|---|---|
| Read, message, continue and stop your own sessions | Reach another member's sessions |
| Read the tasks you can see | Create, close, archive or delete a task, or accept a proposal |
| Comment on your tasks, change their stage and start them | Approve gated operations |
| Decide prompts and offers left to it | Answer one that waits for you, or allow a tool for always |
| Start an agent on a task that exists | Change your settings, or act once you are back |

An agent it starts gets only the rights of the task it works on. Podium refuses the overseer's own
tool prompts for steps that are hard to undo. The overseer is also told not to edit code, merge,
publish or spend money itself, to answer prompts only through Podium, and never to write that you
approved something; those are instructions, not a technical barrier.

Each time away is one run with a new overseer. It is given what the last one left for it, and Podium
logs each prompt and offer that is accepted, decided or held. If the overseer ends, Podium starts another, three times in all
in one run, and gives it the log so far.

When you turn away mode off, the overseer loses its rights at once. Within 15 seconds Podium asks it
for a handover: what moved on, what it decided for you and what still waits for you. It has three
minutes to write it, then its session is parked. If none comes, Podium writes one from the log. The
last 30 runs are kept, and only you can see them.

Away mode uses tokens for as long as it is on.

## Related

- [When a plan is used up](everyday-tools.md#when-a-plan-is-used-up): what a waiting session does.
- [Auto-fix](github.md#auto-fix) sends failing pull request checks to the agent, whether you are away or not.
- [Keeping a Mac awake](adding-a-machine.md#keeping-a-mac-awake-while-agents-work), so agents do not
  stop when nobody uses it.
