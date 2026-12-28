/** The saved prompts this person holds (POD-15): their own, and every project's. */
import './workflow-models'
import { compareShallow, computed } from 'mobx'
import { here } from './lookup'
import type { SavedPromptModel } from './models'
import type { MobxPool } from './pool'
import { placeholderNames } from './prompt-placeholders'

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

/** TRACKED: what a session's chat box offers: the person's own prompts, and its project's. */
export function offeredPrompts(
  pool: MobxPool,
  sessionId: string | undefined,
): readonly SavedPromptModel[] {
  const project = sessionId ? sessionProject(pool, sessionId) : undefined
  return savedPrompts(pool).filter((prompt) => prompt.repoId === null || prompt.repoId === project)
}

/**
 * TRACKED: the names of the places a saved prompt left in `draft`. Braces a person typed for
 * another reason are not a saved prompt's and are not named.
 */
export function unfilledPlaces(
  pool: MobxPool,
  sessionId: string | undefined,
  draft: string,
): readonly string[] {
  const left = draft.includes('{{') ? placeholderNames(draft) : []
  if (left.length === 0) return left
  const places = new Set(offeredPrompts(pool, sessionId).flatMap((p) => placeholderNames(p.text)))
  return left.filter((name) => places.has(name))
}

/** A prompt's text on one line, for a list. */
export function promptPreview(text: string): string {
  return text.trim().replace(/\s+/g, ' ').slice(0, 200)
}

/** Who wrote a project's saved prompt, and who changed it last when that is somebody else. */
export function promptAuthors(
  prompt: { readonly createdBy: string; readonly updatedBy: string },
  nameOf: (id: string) => string,
): string {
  const author = `By ${nameOf(prompt.createdBy)}`
  return prompt.updatedBy === prompt.createdBy
    ? author
    : `${author}, changed by ${nameOf(prompt.updatedBy)}`
}
