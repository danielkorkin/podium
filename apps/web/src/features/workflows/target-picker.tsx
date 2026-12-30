/** Choose a task, a project or a session by name. Nobody types or sees an id. */
import { LOADING } from '@podium/client-graph/worklist/rollup'
import type { JSX } from 'react'
import { useState } from 'react'
import { Combobox, ComboboxOption } from '@/components/ui/combobox'
import {
  TARGET_WORD,
  type TargetKind,
  useTargetChoices,
  useTargetName,
  useTargetNote,
} from './targets'

/** The name of what an id points at, or that this person cannot open it. */
export function TargetName({ kind, id }: { kind: TargetKind; id: string }): JSX.Element {
  const name = useTargetName(kind, id)
  if (name === LOADING) return <span className="text-text-dim">Loading…</span>
  if (name === null)
    return <span className="text-text-dim">A {TARGET_WORD[kind]} you can’t open</span>
  return <>{name}</>
}

/** Only running sessions are listed, so the list says so and how to reach the others. */
const BY_REFERENCE = 'Type a session’s reference, like ABC-12-A, to pick another.'

function Choice({ kind, id }: { kind: TargetKind; id: string }): JSX.Element {
  return (
    <ComboboxOption detail={useTargetNote(kind, id)}>
      <TargetName kind={kind} id={id} />
    </ComboboxOption>
  )
}

export function TargetPicker({
  id,
  kind,
  value,
  onChange,
  disabled = false,
}: {
  /** Given by the field, so its label names this control. */
  id?: string
  kind: TargetKind
  /** The chosen id, or empty. */
  value: string
  onChange: (id: string) => void
  disabled?: boolean
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const choices = useTargetChoices(kind, query, open)
  const word = TARGET_WORD[kind]
  const sessions = kind === 'session'

  return (
    <Combobox
      id={id}
      label={`Choose a ${word}`}
      searchLabel={`Search ${word}s`}
      items={choices.ids}
      value={value}
      onValueChange={onChange}
      renderItem={(choice) => <Choice kind={kind} id={choice} />}
      query={query}
      onQueryChange={setQuery}
      open={open}
      onOpenChange={setOpen}
      pending={choices.pending}
      error={
        choices.partial ? `Couldn’t search every ${word}, only the ones on this device.` : undefined
      }
      heading={sessions && query.trim() === '' ? 'Running sessions' : undefined}
      empty={sessions ? `No session is running. ${BY_REFERENCE}` : `No ${word}s yet.`}
      noMatch={(typed) =>
        sessions
          ? `No running session matches “${typed}”. ${BY_REFERENCE}`
          : `No ${word} matches “${typed}”.`
      }
      disabled={disabled}
    />
  )
}
