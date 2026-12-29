import { randomUUID } from '@podium/client-core/id'
import { bundledDescriptorFor } from '@podium/harness/browser'
import { AgentToolServer, BUILTIN_HARNESS_KINDS } from '@podium/model/browser'
import { Plus, X } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { ConfirmInline, Row, Section } from './shared'

type Kind = AgentToolServer['transport']['type']
interface Entry {
  key: string
  name: string
  value: string
  secret: boolean
}

const newKey = randomUUID
const entriesOf = (server: AgentToolServer | undefined): Entry[] => {
  const transport = server?.transport
  const entries = !transport ? [] : transport.type === 'http' ? transport.headers : transport.env
  return entries.map((entry) => ({ ...entry, key: newKey() }))
}

/** One shared MCP server's form. A secret's saved value is never shown: leaving its field empty
 *  keeps it, typing replaces it. */
export function AgentToolEditor({
  server,
  taken,
  isSaved,
  onSave,
  onRemove,
  onCancel,
}: {
  server: AgentToolServer | undefined
  /** The names other servers have. */
  taken: readonly string[]
  isSaved: (secretName: string) => boolean
  /** The server for the settings, and the secret values typed here, by name. */
  onSave: (server: AgentToolServer, secrets: Map<string, string>) => Promise<void>
  onRemove: () => Promise<void>
  onCancel: () => void
}) {
  const id = useId()
  const initial = server?.transport
  const [name, setName] = useState(server?.name ?? '')
  const [kind, setKind] = useState<Kind>(initial?.type ?? 'stdio')
  const [url, setUrl] = useState(initial?.type === 'http' ? initial.url : '')
  const [command, setCommand] = useState(initial?.type === 'stdio' ? initial.command : '')
  const [args, setArgs] = useState(initial?.type === 'stdio' ? initial.args.join('\n') : '')
  const [startWithSession, setStartWithSession] = useState(
    initial?.type === 'stdio' && initial.startWithSession === true,
  )
  const [entries, setEntries] = useState(() => entriesOf(server))
  const [harnesses, setHarnesses] = useState<readonly string[]>(
    server?.harnesses ?? BUILTIN_HARNESS_KINDS,
  )
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [removing, setRemoving] = useState(false)
  const what = kind === 'http' ? 'header' : 'variable'
  // A saved value belongs to this server's own kind: switching the kind starts over.
  const saved = (entry: Entry) => initial?.type === kind && isSaved(entry.name.trim())

  const change = (key: string, next: Partial<Entry>) =>
    setEntries(entries.map((entry) => (entry.key === key ? { ...entry, ...next } : entry)))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (pending) return
    const used = entries.filter((entry) => entry.name.trim() !== '' || entry.value !== '')
    const values = used.map(({ name, value, secret }) => ({
      name: name.trim(),
      value: secret ? '' : value,
      secret,
    }))
    const parsed = AgentToolServer.safeParse({
      id: server?.id ?? newKey(),
      name: name.trim(),
      enabled: server?.enabled ?? true,
      ...(harnesses.length < BUILTIN_HARNESS_KINDS.length ? { harnesses } : {}),
      transport:
        kind === 'http'
          ? { type: 'http', url: url.trim(), headers: values }
          : {
              type: 'stdio',
              command: command.trim(),
              args: args.split('\n').filter((line) => line !== ''),
              env: values,
              ...(startWithSession ? { startWithSession } : {}),
            },
    })
    const names = values.map((entry) => entry.name.toLowerCase())
    const empty = used.find((entry) => entry.secret && entry.value === '' && !saved(entry))
    const broken = used.find((entry) => entry.secret && /[\r\n\0]/.test(entry.value))
    const problem = !name.trim()
      ? 'Enter a name.'
      : taken.includes(name.trim())
        ? 'Another shared server has this name.'
        : harnesses.length === 0
          ? 'Choose at least one agent.'
          : !parsed.success
            ? (parsed.error.issues[0]?.message ?? 'Check the fields.')
            : new Set(names).size < names.length
              ? `Two ${what}s have the same name.`
              : empty
                ? `Enter a value for ${empty.name}.`
                : broken
                  ? `The value of ${broken.name} must be one line.`
                  : null
    setError(problem)
    if (problem || !parsed.success) return
    setPending(true)
    try {
      await onSave(
        parsed.data,
        new Map(
          used
            .filter((entry) => entry.secret && entry.value !== '')
            .map((entry) => [entry.name.trim(), entry.value]),
        ),
      )
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setPending(false)
    }
  }

  return (
    <>
      <form onSubmit={(event) => void submit(event)}>
        <Section>
          <Row label="Name" description="Lower-case letters, digits and dashes.">
            <Input
              aria-label="Name"
              autoFocus={!server}
              autoComplete="off"
              spellCheck={false}
              placeholder="docs"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Row>
          <Row
            label="How agents reach it"
            description={
              kind === 'http'
                ? 'Agents connect to an address.'
                : 'Each session runs this command on its own machine, so it must be installed there.'
            }
          >
            <fieldset aria-label="How agents reach it" className="settings-segmented">
              {(['stdio', 'http'] as const).map((option) => (
                <Button
                  key={option}
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-pressed={kind === option}
                  onClick={() => setKind(option)}
                >
                  {option === 'stdio' ? 'Command' : 'Web address'}
                </Button>
              ))}
            </fieldset>
          </Row>
          {kind === 'http' ? (
            <Row label="Address">
              <Input
                aria-label="Address"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://mcp.example.com/mcp"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
              />
            </Row>
          ) : (
            <>
              <Row label="Command" description="The program only, such as npx.">
                <Input
                  aria-label="Command"
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono"
                  placeholder="npx"
                  value={command}
                  onChange={(event) => setCommand(event.target.value)}
                />
              </Row>
              <Row
                label="Arguments"
                description="One on each line. Put keys and tokens in a variable, not here."
              >
                <Textarea
                  aria-label="Arguments"
                  spellCheck={false}
                  className="font-mono"
                  placeholder={'-y\n@example/docs-mcp'}
                  value={args}
                  onChange={(event) => setArgs(event.target.value)}
                />
              </Row>
              <Row
                label="Start with every session"
                description="Off, it starts when an agent first uses it, which saves memory. Turn this on for a server that works in the background."
              >
                <Switch
                  aria-label="Start with every session"
                  checked={startWithSession}
                  onCheckedChange={setStartWithSession}
                />
              </Row>
            </>
          )}
        </Section>
        <div className="mt-6">
          <Section
            title={kind === 'http' ? 'Headers' : 'Variables'}
            hint="A secret value is stored encrypted on the server and never shown again."
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setEntries([...entries, { key: newKey(), name: '', value: '', secret: true }])
                }
              >
                <Plus aria-hidden="true" />
                Add {what}
              </Button>
            }
            list={false}
          >
            {entries.map((entry, i) => (
              <div key={entry.key} className="mt-2 flex flex-wrap items-center gap-2">
                <Input
                  aria-label={`Name of ${what} ${i + 1}`}
                  autoComplete="off"
                  spellCheck={false}
                  className="min-w-32 flex-1 font-mono"
                  placeholder={kind === 'http' ? 'Authorization' : 'DOCS_API_KEY'}
                  value={entry.name}
                  onChange={(event) => change(entry.key, { name: event.target.value })}
                />
                <Input
                  aria-label={`Value of ${what} ${i + 1}`}
                  type={entry.secret ? 'password' : 'text'}
                  autoComplete="off"
                  spellCheck={false}
                  className="min-w-40 flex-[2] font-mono"
                  placeholder={
                    entry.secret && saved(entry) ? 'Saved. Type to replace it.' : 'Value'
                  }
                  value={entry.value}
                  onChange={(event) => change(entry.key, { value: event.target.value })}
                />
                <label
                  className="settings-prose flex items-center gap-1.5"
                  htmlFor={`${id}-secret-${entry.key}`}
                >
                  <Checkbox
                    id={`${id}-secret-${entry.key}`}
                    checked={entry.secret}
                    onCheckedChange={(secret) => change(entry.key, { secret: secret === true })}
                  />
                  Secret
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${what} ${i + 1}`}
                  onClick={() => setEntries(entries.filter((other) => other.key !== entry.key))}
                >
                  <X aria-hidden="true" />
                </Button>
              </div>
            ))}
          </Section>
        </div>
        <div className="mt-6">
          <Section title="Agents" hint="Which agents start with it." list={false}>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
              {BUILTIN_HARNESS_KINDS.map((harness) => (
                <label
                  key={harness}
                  className="settings-label flex items-center gap-2"
                  htmlFor={`${id}-${harness}`}
                >
                  <Checkbox
                    id={`${id}-${harness}`}
                    checked={harnesses.includes(harness)}
                    onCheckedChange={(on) =>
                      setHarnesses(
                        BUILTIN_HARNESS_KINDS.filter((other) =>
                          other === harness ? on === true : harnesses.includes(other),
                        ),
                      )
                    }
                  />
                  {bundledDescriptorFor(harness)?.label ?? harness}
                </label>
              ))}
            </div>
          </Section>
        </div>
        {error && (
          <p className="settings-prose mt-4 text-destructive" role="alert">
            {error}
          </p>
        )}
        <div className="mt-6 flex items-center gap-2">
          {server && (
            <Button
              type="button"
              variant="destructive"
              disabled={pending}
              onClick={() => setRemoving(true)}
            >
              Remove
            </Button>
          )}
          <span className="flex-1" />
          <Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" pending={pending} pendingLabel="Saving…">
            {server ? 'Save' : 'Add server'}
          </Button>
        </div>
      </form>
      {removing && server && (
        <ConfirmInline
          sentence={`Remove ${server.name}? New sessions start without it, and its saved secrets are deleted.`}
          actionLabel="Remove server"
          destructive
          onConfirm={onRemove}
          onCancel={() => setRemoving(false)}
        />
      )}
    </>
  )
}
