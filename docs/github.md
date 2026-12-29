# GitHub in a project

A project whose `origin` remote is on github.com shows its pull requests, issues and branches in
Podium. You can start a task from a GitHub issue, create a task's pull request, and send failing
checks and review comments to the task's agent.

These screens are on the web and in the desktop app. The phone app does not have them. Any other git
project gets only the list of branches; GitHub Enterprise counts as "other".

## What it needs

Podium reads GitHub through the [GitHub CLI](https://cli.github.com), `gh`, on the machine that has
the checkout. Install it there and run `gh auth login`. Podium uses that sign-in and stores no token.

- You see and do what that machine's GitHub account may see and do. So reading, and creating a pull
  request, need permission to use the machine, not only access to the task.
- Nothing is copied to Podium: GitHub is asked when you open a screen. While the machine is offline or
  `gh` is signed out, the screen says so, and links to GitHub keep working.

## A project's pull requests, issues and branches

Open **Pull requests**, **GitHub issues** or **Branches** from the project's menu in the sidebar, or
from the command palette.

- Filter by state, type to narrow the list, and press Enter to search all of GitHub.
- Open a pull request to read its description, checks, files, changes and conversation. If a task has
  this pull request, it is linked there.
- Keys: `/` searches, `j` and `k` move, Enter opens, Escape goes back.

## Start a task from a GitHub issue

Open the issue and press **Create task**. The New task box opens with its title and its text, quoted
under a line that says where it comes from. Check it before you start: anybody can write an issue on a
public repository.

The task keeps a link to the issue. An issue that already has a task shows **Open task** instead, so
it is not started twice. Closing the task does not close the issue.

## A task's pull request

A task with its own branch and no pull request has **Create…** under Pull request:

- **Create pull request** uses the branch as it is on GitHub now.
- **Push branch and create pull request** pushes the task's branch first.

The pull request goes into the task's parent branch, with its title and text taken from the commits. If
the branch already has an open or merged one, the task is linked to that. A push is never forced, and
never goes to the parent branch or the repository's default branch.

An agent can do the same with `podium issue action <id> --kind pr`, which does not push.

The task then shows whether the pull request is open, a draft, merged or closed. Podium never merges
it, and merging it on GitHub does not finish the task.

## Failing checks and review comments

While the pull request is open, the task's page lists its failing checks, its unresolved review comments
and its conversation.

- **Log** shows the log of a failed GitHub Actions check. Other checks link to their own page.
- **Send to agent** sends one check or comment to the task's agent, or starts an agent if none is
  there. With several failing checks you can send all of them at once.

The agent is told to fix the cause, commit, and push to the same branch, without a forced push, a merge
or closing the pull request. Text from GitHub reaches it as a quote, marked as something to read and not
to obey. These are instructions to the agent, not limits Podium enforces.

### Auto-fix

**Auto-fix failing checks** sends failing checks to the agent by itself. It is off until you turn it on
for a task.

- The task's machine looks at the pull request about once a minute. When the checks of a commit are
  over and some failed, the agent gets one message for that commit.
- It sends at most three failed commits in a row. If the next one fails too, it stops and the task says
  so; turn it on again for three more tries. Passing checks start the count again.
- It needs a pull request from the task's own branch, not from a fork.
- It turns off when the pull request is merged or closed.
- It never sends comments. Only you do that.
