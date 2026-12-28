/** Settings → Saved prompts (POD-15): the prompts the chat box's `/` menu offers. */
import { here } from '@podium/client-graph/lookup'
import type { SavedPromptModel } from '@podium/client-graph/models'
import type { MobxPool } from '@podium/client-graph/pool'
import { useOpeningView } from '@podium/client-graph/react'
import { savedPrompts } from '@podium/client-graph/saved-prompts'
import { SettingsRepositories } from '@podium/client-graph/settings-repositories'
import { Plus } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { Button } from '@/components/ui/button'
import { Row, Section } from '@/features/settings/sections/shared'
import { useSettingsFrame } from '@/features/settings/settings-frame'
import { memberDisplayName, useMemberRoster } from '@/lib/member-roster'
import { promptAuthors } from '@/lib/prompt-authors'
import { SavedPromptEditor } from './SavedPromptEditor'

const create = (pool: MobxPool) => new SettingsRepositories(pool)

export const SavedPromptsSection = observer(function SavedPromptsSection() {
  const pool = useWorklistPool()
  const repositories = useOpeningView(pool, create)
  const roster = useMemberRoster(true)
  const { openTakeover, closeTakeover } = useSettingsFrame()
  if (!pool || !repositories)
    return (
      <p className="settings-prose" role="status">
        Loading your prompts…
      </p>
    )
  const all = savedPrompts(pool)
  const own = all.filter((prompt) => prompt.repoId === null)
  const projects = [...new Set(all.flatMap((prompt) => prompt.repoId ?? []))]
    // A project that is no longer here keeps its place, so its prompts can still be deleted.
    .map((id) => ({
      id,
      name: here(pool.model('repo', id))?.name ?? 'A project not here any more',
    }))
    .sort((a, b) => a.name.localeCompare(b.name))

  const edit = (prompt?: SavedPromptModel) =>
    openTakeover({
      title: prompt ? prompt.name : 'New prompt',
      content: (
        <SavedPromptEditor
          pool={pool}
          prompt={prompt}
          repositories={repositories}
          onDone={closeTakeover}
        />
      ),
    })
  const row = (prompt: SavedPromptModel) => (
    <Row
      key={prompt.id}
      label={prompt.name}
      description={
        <>
          <span className="line-clamp-2 break-words">{prompt.text}</span>
          {prompt.repoId !== null && (
            <span className="block">
              {promptAuthors(prompt, (id) => memberDisplayName(roster, id, 'a member'))}
            </span>
          )}
        </>
      }
    >
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Edit ${prompt.name}`}
        onClick={() => edit(prompt)}
      >
        Edit
      </Button>
    </Row>
  )
  return (
    <>
      <Section
        title="Your prompts"
        hint="Only you can see these. They are offered in every chat."
        action={
          <Button variant="outline" size="sm" onClick={() => edit()}>
            <Plus aria-hidden="true" />
            New prompt
          </Button>
        }
      >
        {own.length === 0 && (
          <div className="settings-list-note">
            <p className="settings-label">No prompts of your own yet</p>
            <p className="settings-prose mt-1">
              Save the text you keep typing again, then find it with / in any chat.
            </p>
          </div>
        )}
        {own.map(row)}
      </Section>
      {projects.map(({ id, name }) => (
        <Section
          key={id}
          title={name}
          hint="Every member can use and change these. They are offered in this project’s chats."
        >
          {all.filter((prompt) => prompt.repoId === id).map(row)}
        </Section>
      ))}
    </>
  )
})
