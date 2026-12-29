import { useRequestClient } from '@podium/client-core/react'
import type { SessionId } from '@podium/model/browser'
import { OnePasswordReference, SESSION_SECRET_MAX } from '@podium/protocol'
import { KeyRound } from 'lucide-react'
import type { JSX, KeyboardEvent } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import type { Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { isOnePasswordReference, secretMention, secretName } from './secret-command'

/**
 * THE MASKED FIELD BEHIND `/secret`. The value lives in this component's state and in one request;
 * the draft gets `secretMention`, which holds the file's path only.
 */
export function SecretForm({
  sessionId,
  initialValue,
  onDone,
  onCancel,
}: {
  sessionId: SessionId
  initialValue: string
  /** The text for the message, once the file is on the machine. */
  onDone: (mention: string) => void
  onCancel: () => void
}): JSX.Element {
  const trpc = useRequestClient<Trpc>()
  const id = useId()
  const nameRef = useRef<HTMLInputElement>(null)
  const valueRef = useRef<HTMLInputElement>(null)
  const pasted = useRef(initialValue !== '')
  const [typedName, setTypedName] = useState('')
  const [value, setValue] = useState(initialValue)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    // A person who types on after `/secret ` types the value: only the masked field may take it.
    ;(pasted.current ? nameRef : valueRef).current?.focus()
    return () => {
      open.current = false
    }
  }, [])

  const name = secretName(typedName)
  const reference = isOnePasswordReference(value)
  // A password field drops line breaks, which would break a private key: it is held here instead.
  const lines = value.includes('\n') ? value.trimEnd().split('\n').length : 0
  const ready = /[A-Z0-9]/.test(name) && value.trim() !== '' && !saving

  const save = async (): Promise<void> => {
    if (!ready) return
    const trimmed = value.trim()
    if (reference && !OnePasswordReference.safeParse(trimmed).success) {
      setError('This is not a 1Password reference. Copy it as op://vault/item/field.')
      return
    }
    if (value.length > SESSION_SECRET_MAX) {
      setError('This secret is too long (at most 64 KB).')
      return
    }
    setSaving(true)
    setError(null)
    let failure = 'Podium could not reach the server. Nothing was added to your message.'
    try {
      const answer = await trpc.sessions.giveSecret.mutate({
        sessionId,
        name,
        source: reference ? { reference: trimmed } : { value },
      })
      if (!open.current) return
      if ('path' in answer) return onDone(secretMention(name, answer.path))
      failure = answer.refusal.detail
    } catch {
      // The request held the value: its error is not shown or logged.
    }
    if (!open.current) return
    setSaving(false)
    setError(failure)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // The composer and the pane around it have their own Escape and Enter.
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      onCancel()
    } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      event.preventDefault()
      if (ready) void save()
      else (value.trim() === '' ? valueRef : nameRef).current?.focus()
    }
  }

  return (
    <div
      role="dialog"
      aria-label="Give the agent a secret"
      onKeyDown={onKeyDown}
      className="absolute right-0 bottom-[calc(100%+10px)] left-0 z-30 flex max-w-[520px] flex-col gap-2.5 rounded-md border border-input bg-muted p-3 font-sans text-xs text-foreground shadow-[0_-8px_24px_var(--carve-popover-far)]"
    >
      <div className="flex items-center gap-2 font-medium">
        <KeyRound size={14} aria-hidden="true" />
        Give the agent a secret
      </div>
      <div className="flex flex-wrap gap-2">
        <label className="flex min-w-[180px] flex-[2] flex-col gap-1" htmlFor={`${id}-value`}>
          Value or op:// reference
          <Input
            ref={valueRef}
            id={`${id}-value`}
            type="password"
            value={lines ? '' : value}
            placeholder={lines ? `${lines} lines pasted` : undefined}
            autoComplete="new-password"
            data-1p-ignore
            disabled={saving}
            onChange={(e) => setValue(e.target.value)}
            onPaste={(e) => {
              const text = e.clipboardData.getData('text')
              if (!text.trimEnd().includes('\n')) return
              e.preventDefault()
              setValue(text)
            }}
          />
        </label>
        <label className="flex min-w-[130px] flex-1 flex-col gap-1" htmlFor={`${id}-name`}>
          Name
          <Input
            ref={nameRef}
            id={`${id}-name`}
            value={typedName}
            placeholder="STRIPE_KEY"
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
            disabled={saving}
            onChange={(e) => setTypedName(e.target.value)}
          />
        </label>
      </div>
      <p className="text-muted-foreground">
        {reference
          ? "1Password on the agent's machine looks this up. It may ask you to approve it there."
          : "Saved as a private file on the agent's machine, for up to a day. Your message gets the file's location, not the value. The agent can read it."}
      </p>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" size="sm" disabled={!ready} onClick={() => void save()}>
          {saving ? (reference ? 'Waiting for 1Password…' : 'Saving…') : 'Add to message'}
        </Button>
      </div>
    </div>
  )
}
