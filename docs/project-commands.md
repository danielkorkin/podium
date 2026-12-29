# Project commands

A repository can tell Podium how to prepare a new worktree, start its app, run its tests and clean
up. Commit a file at `.podium/project.json`:

```json
{
  "version": 1,
  "copy": [".env", "apps/web/.env.local"],
  "setup": ["bun install", "./scripts/seed.sh"],
  "run": "bun run dev",
  "test": { "command": "bun run test", "results": ["reports/web.xml", "reports/server.xml"] },
  "teardown": "docker compose down",
  "setupTimeoutSeconds": 600,
  "teardownTimeoutSeconds": 120
}
```

Every field but `version` is optional.

| Field | What it does |
|---|---|
| `copy` | Files copied from the main checkout into a new worktree, before `setup`. |
| `setup` | Runs once in a new worktree. |
| `run` | Starts the app. |
| `test` | Runs the tests. `results` names the result files, one path or a list. |
| `teardown` | Runs in the worktree before it is removed. |
| `setupTimeoutSeconds` | 600 by default, at most 3600. |
| `teardownTimeoutSeconds` | 120 by default, at most 600. |

A command is one line, a list of lines run in order (the first that fails stops the rest), or one of
those per system: `{ "posix": "./setup.sh", "windows": "powershell -File setup.ps1" }`. Lines run in
`sh` on macOS and Linux and in `cmd` on Windows, from the worktree's root. The file may be up to
16 KB. Podium names fields it does not know in the review, and ignores them.

Podium copies files and runs `setup`, `teardown` and `test`. `run` starts when you press **Run app** in
the app preview ([live-previews.md](live-previews.md)).

None of these commands has been tested on Windows yet.

## Approval

Nothing is copied or run until you approve it. The task's own page and the agent's session show
**Project setup: waiting for your approval**; for tests it is under **Tests** on the task's page.
**Review** lists the commands, the files to copy, and the path and content hash of each script a
command names. You are asked again when any of these change:

- a command, the copy list, a result path or a time limit, in the file or in your own overrides;
- the contents of a repository script a command names directly, such as `./scripts/seed.sh`.

A file committed to the repository counts wherever a command names it. A file git does not track
counts when a command may run it; files your commands only write, such as a log, a copied config or
a path under `results`, do not. When Podium cannot tell, it asks again, and **Review** names the
files that are new or changed.

Podium compares the approved content with the worktree's own files just before it runs them.
Approvals belong to one person and one project. Each approved version stays approved, so branches
with different commands do not ask you every time. Settings → Projects → your project → **Forget**
takes them all back.

An agent cannot approve through Podium: the server accepts an approval only from a signed-in person,
and only for commands it showed on that task.

What an approval does not cover:

- **Code a command starts indirectly.** Package scripts, dependency install scripts and files a
  script loads are not part of the approved content, and can change without a new question.
- **Programs running as you.** Agents run as your own user on the machine. One that sets out to read
  your browser's or Podium's files could act as you. Approval guards against unreviewed commands,
  not against a hostile program that already runs under your account.

## Your own overrides

Settings → Projects → your project → **Your overrides** takes the same fields, without `version`. A
field there replaces the file's in your worktrees only, and needs your approval like the file does.
It also works for a repository with no file. Everyone who can see a task can read the commands its
setup shows, your overrides among them. Keep secrets in files listed under `copy`, not in a command.

## When setup runs

Setup runs once, when Podium makes a worktree for a task. Taking over a worktree that is already
there does not run it.

- **You approved this project's commands before:** the first agent in the new worktree waits for
  setup, at most for its time limit, and its session says so. **Start without setup** there, or
  cancelling the setup on the task, lets the agent start at once. Podium does not start a cancelled
  setup again by itself; **Retry** on the task does. Cancelling the agent's start cancels its setup
  too, and the next start runs setup from the beginning.
- **You have not:** the agent starts without waiting, so unattended work never hangs. The task shows
  the setup waiting for you, and so does the agent's session, with a way to review it. It runs once
  you approve.
- **Setup failed, timed out, was cancelled, or the commands changed since you approved them:** the
  agent starts, and is told that setup did not complete. The task keeps the output and offers
  **Retry**.

Setup holds no repository lock, so a long install does not block other tasks. A cancel or a timeout
stops the command and everything it started.

## Tests

**Run tests** on the task, or `podium issue test <id> --wait`, runs the `test` command in the task's
worktree. Nothing runs it by itself. The task then shows what Podium saw, never what an agent said:

| Shown | When |
|---|---|
| **Tests not run** | The project names a test command, and it has not run in this worktree. |
| **Passed** | The command ended with exit code 0, every file under `results` was written and read, none reports a failure, and at least one test ran. |
| **Failed** | A result file reports a failure, or the command ended with another exit code. The task says which. |
| **No tests ran** | The result files name no test, or only skipped ones. |
| **Incomplete** | The run was stopped, reached its limit of 60 minutes, was cut off by a restart, or left a file under `results` unwritten or unreadable. |

`results` names JUnit XML files, which most test tools can write. They give the counts and the names
of the failed tests. A file counts only if this run wrote it, so an old report is never taken for a
new one. Without `results`, the exit code alone decides, and the task says that no counts were
reported.

A result file must be in the worktree, at most 16 MB, and without a DOCTYPE.

The result names the commit it tested, and says when there were uncommitted changes, and when an
agent started the run. Podium compares the files before and after the run:

- **A file the run changed, or an agent changed meanwhile:** the task says that the code changed
  while the tests ran, and names it.
- **New untracked files, such as a log or `coverage/`:** these count as output of the tests and do
  not make the result stale. The task names them, because an agent may have added one of them.
- **Files git ignores**, and those under `results`, do not count.

If every result says that the code changed, look at the file it names. When your tests write that
file (a log that was there before the first run, or one git tracks), add it to `.gitignore`, and
take it out of git with `git rm --cached` if it is tracked. A JUnit report belongs under `results`
instead. Name no other kind of file there: Podium could not read it, and the run would be incomplete.

After that, Podium compares again at the end of an agent's turn and on commits. The task shows when
it last did, and says when the code has changed since the run. An edit made during a turn shows once
it ends.

Only runs started through Podium count. Tests an agent runs in its own terminal do not change the
task's result, and nothing lets an agent write one. An agent's run uses its person's approvals. A
worktree runs its tests once at a time.

These are the tests on your machine. The checks of a pull request on GitHub are shown separately: see
[GitHub in a project](github.md#failing-checks-and-review-comments).

## Copied files

- A file already in the worktree is never overwritten.
- Both ends are checked after following symbolic links: a source outside the main checkout, or a
  destination outside the worktree, is refused.
- If git does not ignore a copied file in the worktree, the task warns you, because an agent could
  commit it.
- Podium never logs or stores the contents. Values of eight characters or more from copied files are
  replaced in the command output it shows; shorter ones are not, so do not print them.

## Teardown

Teardown never keeps a worktree from being removed. If it is not approved, fails or runs out of time,
the removal goes on and the task says so. If it leaves changed files behind, the usual rule applies
and the worktree is kept. Teardown can run a second time, for example when the machine restarts
halfway, so write commands that are safe to repeat.

## Environment

Commands get the machine's environment without Podium's own `PODIUM_*` variables, plus:

| Variable | Value |
|---|---|
| `PODIUM_MAIN_CHECKOUT` | The repository's main checkout. |
| `PODIUM_WORKTREE` | The worktree the command runs in. |
