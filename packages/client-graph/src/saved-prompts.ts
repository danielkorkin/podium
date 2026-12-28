/** The saved prompts this person holds (POD-15): their own, and every project's. */
import './workflow-models'
import { compareShallow, computed } from 'mobx'
import { here } from './lookup'
import type { SavedPromptModel } from './models'
import type { MobxPool } from './pool'

/** TRACKED: every saved prompt, by name. */
export function savedPrompts(pool: MobxPool): readonly SavedPromptModel[] {
  return pool.sources
    .view('saved-prompts', () =>
      computed(
        () => {
          const out: SavedPromptModel[] = []
          for (const id of pool.tables.savedPrompt?.keys() ?? []) {
            const prompt = here(pool.model('savedPrompt', id))
            if (prompt !== undefined) out.push(prompt as SavedPromptModel)
          }
          return out.sort(
            (a, b) =>
              a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) ||
              a.createdAt.localeCompare(b.createdAt),
          )
        },
        { equals: compareShallow },
      ),
    )
    .get()
}

/** TRACKED: the project a session works in: its checkout's, else its task's. */
export function sessionProject(pool: MobxPool, sessionId: string): string | undefined {
  const session = here(pool.model('session', sessionId))
  const lane = session?.worktreeLink
  const checkout = lane ? here(pool.model('worktree', lane)) : undefined
  if (checkout?.repoId) return checkout.repoId
  const task = session?.issueLink
  return (task ? here(pool.model('issue', task))?.repoId : undefined) ?? undefined
}
