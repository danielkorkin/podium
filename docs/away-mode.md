# Away mode

Away mode lets your agents work on while nobody is there to answer them. Turn it on under
Settings → Agents → Session behaviour, or with “Turn on away mode” in the command palette. It stays on
until you turn it off: there, or with **I’m back** in the bar at the bottom of the window. It is
personal, and acts only on your own sessions.

## Prompts it answers

Every 15 seconds Podium looks at your sessions and accepts what is waiting, at most five at a time.
That includes prompts and offers from before you turned it on.

| Waiting | What it does |
|---|---|
| A question with options | Takes the option marked “(Recommended)”, or the first one if none is marked |
| A plan | Approves it |
| A tool permission | Allows it once, never always |
| How to resume a session | Resumes the full session |
| An offer's buttons | Takes the first one that needs no text from you |

**This includes merges** and anything else an agent offers as its first button. An accepted offer
reaches the agent as a message from `away-mode`, not as your words, so an agent that needs your own
approval may still refuse.

It cannot answer:

- sign-ins, forms, and questions without options;
- permission prompts that appear only in an agent's terminal, which Podium cannot press safely;
- the menu of a used-up plan: the session waits for the reset;
- a Concertmaster's questions, and Podium's own approvals of gated operations.

## The overseer

Podium starts one agent, your default one, as your overseer. It has no task of its own, so it does
not appear among your tasks or in their counts. It hears about sessions that have been stopped for 90
seconds while their task is in planning or in progress, and about prompts that could not be answered.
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
| Start an agent on a task that exists | Change your settings, or act once you are back |

An agent it starts gets only the rights of the task it works on. The overseer is also told not to edit
code, merge, publish or spend money, and never to write that you approved something; those are
instructions, not a technical barrier.

Each time away is one run with a new overseer. It is given what the last one left for it, and Podium
logs each prompt and offer it accepts. If the overseer ends, Podium starts another, three times in all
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
