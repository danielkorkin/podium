import type { SavedPromptModel } from '@podium/client-graph/models'
import { placeholdersIn } from '@podium/client-graph/prompt-placeholders'
import {
  offeredPrompts,
  promptAuthors,
  promptPreview,
  unfilledPlaces,
} from '@podium/client-graph/saved-prompts'
import type { SessionId } from '@podium/model/browser'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { memberDisplayName, useMemberRoster } from '@/lib/member-roster'
import type { SlashEntry, SlashSource } from '@/lib/slash-menu/slash-sources'

const NONE: SlashSource = { id: 'prompts', entries: [] }
const NO_NAMES: readonly string[] = []

function entryOf(prompt: SavedPromptModel, nameOf: (id: string) => string): SlashEntry {
  const { text } = prompt
  const preview = promptPreview(text)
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
  if (!pool) return { source: NONE, unfilled: NO_NAMES }
  const offered = open ? offeredPrompts(pool, sessionId) : []
  return {
    source:
      offered.length > 0
        ? {
            id: 'prompts',
            title: 'Saved prompts',
            anywhere: true,
            entries: offered.map((prompt) =>
              entryOf(prompt, (id) => memberDisplayName(roster, id, 'a member')),
            ),
          }
        : NONE,
    unfilled: unfilledPlaces(pool, sessionId, draft),
  }
}
