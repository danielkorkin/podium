import type { SavedPromptModel } from '@podium/client-graph/models'
import { savedPrompts, sessionProject } from '@podium/client-graph/saved-prompts'
import type { SessionId } from '@podium/model/browser'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { memberDisplayName, useMemberRoster } from '@/lib/member-roster'
import { promptAuthors } from '@/lib/prompt-authors'
import { placeholderNames, placeholdersIn } from '@/lib/slash-menu/placeholders'
import type { SlashEntry, SlashSource } from '@/lib/slash-menu/slash-sources'

const NONE: SlashSource = { id: 'prompts', entries: [] }
const NO_NAMES: readonly string[] = []

function entryOf(prompt: SavedPromptModel, nameOf: (id: string) => string): SlashEntry {
  const { text } = prompt
  const preview = text.trim().replace(/\s+/g, ' ').slice(0, 200)
  const mine = prompt.repoId === null
  return {
    id: prompt.id,
    kind: 'prompt',
    name: prompt.name,
    description: mine ? preview : `${promptAuthors(prompt, nameOf)} · ${preview}`,
    from: mine ? 'Personal' : 'This project',
    insert: text,
    // The first place to fill in, or the end of the text.
    select: placeholdersIn(text)[0] ?? { start: text.length, end: text.length },
  }
}

/**
 * The saved prompts a session's chat box offers (POD-15): the person's own, and its project's.
 * Read it in an observer. `unfilled` names the places a saved prompt left in `draft`; braces a
 * person typed for another reason are not a saved prompt's and are not named.
 */
export function useSavedPrompts(
  sessionId: SessionId | undefined,
  open: boolean,
  draft: string,
): { readonly source: SlashSource; readonly unfilled: readonly string[] } {
  const pool = useWorklistPool()
  const roster = useMemberRoster(open)
  const left = draft.includes('{{') ? placeholderNames(draft) : NO_NAMES
  if (!pool || (!open && left.length === 0)) return { source: NONE, unfilled: NO_NAMES }
  const project = sessionId ? sessionProject(pool, sessionId) : undefined
  const offered = savedPrompts(pool).filter(
    (prompt) => prompt.repoId === null || prompt.repoId === project,
  )
  const places = new Set(left.length > 0 ? offered.flatMap((p) => placeholderNames(p.text)) : [])
  return {
    source:
      open && offered.length > 0
        ? {
            id: 'prompts',
            title: 'Saved prompts',
            anywhere: true,
            entries: offered.map((prompt) =>
              entryOf(prompt, (id) => memberDisplayName(roster, id, 'a member')),
            ),
          }
        : NONE,
    unfilled: left.filter((name) => places.has(name)),
  }
}
