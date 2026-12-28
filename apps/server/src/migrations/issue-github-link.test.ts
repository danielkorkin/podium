import { openDatabase } from '@podium/runtime/sqlite'
import { expect, it } from 'vitest'
import { DRIZZLE_MIGRATIONS } from './drizzle-manifest.generated'
import { runDrizzleMigrations } from './index'

it('an issue from before the GitHub link reads null, and its row is kept as it was', () => {
  const db = openDatabase(':memory:')
  const cut = DRIZZLE_MIGRATIONS.findIndex(({ name }) => name.endsWith('_issue-github-link'))
  expect(cut).toBeGreaterThan(0)
  runDrizzleMigrations(db, DRIZZLE_MIGRATIONS.slice(0, cut))
  db.prepare(
    `INSERT INTO issues
      (workspace_id, id, owner_user_id, created_by_actor, repo_path, seq, title, description, stage, parent_branch,
       default_agent, created_at, updated_at, pr_url)
     VALUES ('local', 'old', 'usr_1', 'usr_1', '/r', 1, 'T', '', 'backlog', 'main', 'auto',
       '2026-01-01', '2026-01-01', 'https://github.com/example/project/pull/1')`,
  ).run()
  const read = () =>
    db.prepare("SELECT * FROM issues WHERE id = 'old'").get() as Record<string, unknown>
  const before = read()
  runDrizzleMigrations(db, DRIZZLE_MIGRATIONS.slice(0, cut + 1))
  expect(read()).toEqual({ ...before, github_issue_url: null })
})
