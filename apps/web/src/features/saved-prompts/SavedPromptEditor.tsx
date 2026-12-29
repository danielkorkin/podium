import { here } from '@podium/client-graph/lookup'
import type { SavedPromptModel } from '@podium/client-graph/models'
import type { MobxPool } from '@podium/client-graph/pool'
import type { SettingsRepositories } from '@podium/client-graph/settings-repositories'
import {
  MAX_SAVED_PROMPT_TEXT,
  mintDeviceId,
  SavedPromptName,
  SavedPromptText,
  savedPromptId,
} from '@podium/model/browser'
import { SyncSubmitRefusedError, submitNow } from '@podium/protocol'
import { observer } from 'mobx-react-lite'
import { type FormEvent, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  ConfirmInline,
  Row,
  Section,
  SegmentedRow,
  SelectRow,
} from '@/features/settings/sections/shared'
import { useSettingsClient } from '@/features/settings/stable-access'
import { memberDisplayName, useMemberRoster } from '@/lib/member-roster'

type Place = 'personal' | 'project'
/** What the person started from, which a save names. */
interface Seen {
  readonly name: string
  readonly text: string
  readonly revision: number
}
const seenOf = ({ name, text, revision }: SavedPromptModel): Seen => ({ name, text, revision })
const isConflict = (failure: unknown): boolean =>
  failure instanceof SyncSubmitRefusedError && failure.refusal.kind === 'conflict'
const SHARED = 'Every member will see this prompt and can change it.'

/**
 * One saved prompt's form. A save names the revision the person started from. When somebody else
 * has changed the prompt since, their version is shown beside what was typed here, and the person
 * chooses; when somebody deleted it, saving makes it again. Nothing typed here is lost.
 */
export const SavedPromptEditor = observer(function SavedPromptEditor({
  pool,
  prompt,
  repositories,
  onDone,
}: {
  pool: MobxPool
  /** Absent for a new one. */
  prompt: SavedPromptModel | undefined
  repositories: SettingsRepositories
  onDone: () => void
}) {
  const { trpc, owner } = useSettingsClient()
  const roster = useMemberRoster()
  const [id] = useState(prompt?.id)
  const [repoId, setRepoId] = useState<string | null>(prompt?.repoId ?? null)
  const [place, setPlace] = useState<Place>(repoId === null ? 'personal' : 'project')
  const [seen, setSeen] = useState(prompt && seenOf(prompt))
  const [name, setName] = useState(prompt?.name ?? '')
  const [text, setText] = useState(prompt?.text ?? '')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [removing, setRemoving] = useState(false)

  const latest = id === undefined ? undefined : here(pool.model('savedPrompt', id))
  const deleted = seen !== undefined && latest === undefined
  const newer =
    seen !== undefined && latest !== undefined && latest.revision > seen.revision && !pending
      ? latest
      : undefined
  const take = (theirs: SavedPromptModel) => {
    setSeen(seenOf(theirs))
    setName(theirs.name)
    setText(theirs.text)
    setError(null)
  }
  // Nothing typed yet: simply show the newer one.
  if (newer && seen && name === seen.name && text === seen.text) take(newer)

  // A save whose answer was lost may have been written. Trying again must not write it twice, so the
  // same words go out under the same write id, which the server answers from its first reply, and a
  // new prompt keeps its record id for as long as it is meant for the same place.
  const sent = useRef<Partial<Record<string, { readonly body: string; readonly id: string }>>>({})
  const made = useRef<{ readonly repoId: string | null; readonly id: string } | null>(null)
  const submit = async (op: 'create' | 'edit', input: object, expectedRevision?: number) => {
    const body = JSON.stringify([input, expectedRevision])
    const last = sent.current[op]
    const mutationId = last?.body === body ? last.id : mintDeviceId('mut_')
    sent.current[op] = { body, id: mutationId }
    await submitNow(trpc, `records.savedPrompt.${op}`, input, {
      mutationId,
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
      action: op === 'create' ? 'save this prompt' : 'change this prompt',
    })
  }
  const create = async (fields: { name: string; text: string }) => {
    if (made.current?.repoId !== repoId) made.current = null
    made.current ??= {
      repoId,
      id: savedPromptId(repoId === null ? owner.principal.userId : null),
    }
    const newId = made.current.id
    try {
      await submit('create', {
        id: newId,
        fields: repoId === null ? fields : { ...fields, repoId },
      })
    } catch (failure) {
      // This id is ours alone: an earlier try was written, and the words changed since.
      if (!isConflict(failure)) throw failure
      await submit('edit', { id: newId, patch: fields }, 1)
    }
  }

  const send = async (work: () => Promise<unknown>) => {
    setError(null)
    setPending(true)
    try {
      await work()
      onDone()
    } catch (failure) {
      setError(
        isConflict(failure)
          ? 'Not saved: somebody changed this prompt first. What you typed is still here.'
          : failure instanceof Error
            ? failure.message
            : String(failure),
      )
    } finally {
      setPending(false)
    }
  }
  const save = (event: FormEvent) => {
    event.preventDefault()
    if (pending || newer) return
    const problem = !SavedPromptName.safeParse(name).success
      ? name.trim() === ''
        ? 'Enter a name.'
        : 'Use a name of at most 80 characters.'
      : !SavedPromptText.safeParse(text).success
        ? text.trim() === ''
          ? 'Enter the text to insert.'
          : `Use at most ${MAX_SAVED_PROMPT_TEXT.toLocaleString()} characters. This has ${text.length.toLocaleString()}.`
        : place === 'project' && repoId === null
          ? 'Choose a project.'
          : null
    setError(problem)
    if (problem) return
    const fields = { name: name.trim(), text }
    void send(() =>
      id !== undefined && seen !== undefined && !deleted
        ? submit('edit', { id, patch: fields }, seen.revision)
        : create(fields),
    )
  }
  const remove = async () => {
    if (id === undefined || seen === undefined) return
    await submitNow(
      trpc,
      'records.savedPrompt.remove',
      { id },
      { expectedRevision: seen.revision, action: 'delete this prompt' },
    )
    onDone()
  }
  const project = repoId === null ? undefined : here(pool.model('repo', repoId))?.name

  return (
    <>
      <form onSubmit={save}>
        <Section>
          {prompt ? (
            <Row
              label="Who can use it"
              description={repoId === null ? 'Only you, in every chat.' : SHARED}
            >
              <span className="settings-prose">
                {repoId === null ? 'Personal' : (project ?? 'A project not here any more')}
              </span>
            </Row>
          ) : (
            <>
              <SegmentedRow<Place>
                label="Who can use it"
                description={place === 'personal' ? 'Only you, in every chat.' : SHARED}
                value={place}
                options={[
                  { value: 'personal', label: 'Personal' },
                  { value: 'project', label: 'Project' },
                ]}
                onChange={(next) => {
                  setPlace(next)
                  if (next === 'personal') setRepoId(null)
                }}
              />
              {place === 'project' && (
                <SelectRow
                  label="Project"
                  description="It is offered in this project’s chats."
                  placeholder="Choose a project"
                  value={repoId ?? ''}
                  options={repositories.rows.map((row) => ({ value: row.repoId, label: row.name }))}
                  onChange={setRepoId}
                />
              )}
            </>
          )}
          <Row label="Name" description="What you look for after typing /.">
            <Input
              aria-label="Name"
              autoFocus={!prompt}
              autoComplete="off"
              placeholder="Review a change"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Row>
        </Section>
        <div className="mt-6">
          <Section
            title="Text"
            hint="Write {{name}} where something changes each time. After you insert the prompt, Tab goes from one such place to the next."
            list={false}
          >
            <Textarea
              aria-label="Text"
              className="mt-2 min-h-48"
              placeholder="Review {{branch}} for bugs. Look hardest at {{area}}."
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </Section>
        </div>
        {newer && (
          <section
            aria-label="The newer version"
            className="mt-6 border-l-2 border-border-strong py-2 pl-4"
          >
            <p className="settings-label" role="status">
              {memberDisplayName(roster, newer.updatedBy, 'Another member')} changed this prompt
              while you were editing
            </p>
            <p className="settings-prose mt-1">
              Yours is still in the fields above. This is the newer one:
            </p>
            <p className="settings-label mt-3 break-words">{newer.name}</p>
            <p className="settings-prose mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap break-words">
              {newer.text}
            </p>
            <div className="mt-3 flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => take(newer)}>
                Use the newer one
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSeen(seenOf(newer))
                  setError(null)
                }}
              >
                Keep mine, to save over it
              </Button>
            </div>
          </section>
        )}
        {deleted && !pending && (
          <p className="settings-prose mt-4" role="status">
            This prompt was deleted while it was open here. Save to make it again.
          </p>
        )}
        {error && (
          <p className="settings-prose mt-4 text-destructive" role="alert">
            {error}
          </p>
        )}
        <div className="mt-6 flex items-center gap-2">
          {prompt && !deleted && (
            <Button
              type="button"
              variant="destructive"
              disabled={pending}
              onClick={() => setRemoving(true)}
            >
              Delete
            </Button>
          )}
          <span className="flex-1" />
          <Button type="button" variant="ghost" disabled={pending} onClick={onDone}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={newer !== undefined}
            pending={pending}
            pendingLabel="Saving…"
          >
            Save
          </Button>
        </div>
      </form>
      {removing && prompt && !deleted && (
        <ConfirmInline
          sentence={
            repoId === null
              ? `Delete ${prompt.name}?`
              : `Delete ${prompt.name}? It goes away for every member.`
          }
          actionLabel="Delete prompt"
          destructive
          onConfirm={remove}
          onCancel={() => setRemoving(false)}
        />
      )}
    </>
  )
})
