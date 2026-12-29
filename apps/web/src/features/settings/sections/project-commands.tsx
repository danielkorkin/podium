/**
 * A PERSON'S OWN COMMANDS FOR ONE PROJECT (POD-18): what they lay over the committed
 * `.podium/project.json`, and taking back what they approved. Both are theirs alone. The answer is
 * asked for when the page opens and after each save; it is not a synced record.
 */
import { asRepoId } from '@podium/model'
import { PROJECT_COMMANDS_FILE, ProjectCommandsOverrides, submitNow } from '@podium/protocol'
import { type JSX, useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useSettingsTrpc } from '@/features/settings/stable-access'
import { settingsReceipt } from '../settings-receipt'
import { Row, Section } from './shared'

const EXAMPLE = '{\n  "setup": "bun install",\n  "copy": [".env"]\n}'

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** The typed text as overrides (`null` for none), or why it is not. */
export function readOverrides(
  text: string,
): { ok: true; value: ProjectCommandsOverrides | null } | { ok: false; error: string } {
  if (text.trim() === '') return { ok: true, value: null }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, error: 'This is not valid JSON.' }
  }
  const parsed = ProjectCommandsOverrides.safeParse(value)
  if (parsed.success) return { ok: true, value: parsed.data }
  const issue = parsed.error.issues[0]
  const at = issue?.path.join('.')
  return { ok: false, error: `${at ? `"${at}": ` : ''}${issue?.message ?? 'Not a valid value.'}` }
}

export function ProjectCommandsSection({
  repoId,
  name,
}: {
  repoId: string
  name: string
}): JSX.Element {
  const trpc = useSettingsTrpc()
  const [saved, setSaved] = useState<{ text: string; approvals: number } | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const answer = await trpc.projectCommands.get.query({ repoId: asRepoId(repoId) })
    return {
      text: answer.overrides ? JSON.stringify(answer.overrides, null, 2) : '',
      approvals: answer.approvals,
    }
  }, [trpc, repoId])

  useEffect(() => {
    let open = true
    load().then(
      (answer) => open && setSaved(answer),
      (cause) => open && setError(messageOf(cause)),
    )
    return () => {
      open = false
    }
  }, [load])

  const run = async (write: () => Promise<unknown>, receipt: string) => {
    setBusy(true)
    setError(null)
    try {
      await write()
      setSaved(await load())
      setDraft(null)
      settingsReceipt(receipt)
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }
  const save = () => {
    const read = readOverrides(draft ?? '')
    if (!read.ok) return setError(read.error)
    void run(
      () =>
        submitNow(
          trpc,
          'projectCommands.setOverrides',
          { repoId, overrides: read.value },
          { action: 'save your overrides' },
        ),
      'Saved',
    )
  }
  const text = draft ?? saved?.text ?? ''
  const changed = draft !== null && draft !== (saved?.text ?? '')
  const approvals = saved?.approvals ?? 0
  return (
    <Section
      title="Commands"
      hint={`Setup, run, test and teardown come from ${PROJECT_COMMANDS_FILE} in the repository. Each new version waits for your approval on the task.`}
    >
      <div className="settings-list-note flex flex-col gap-2">
        <label className="settings-label" htmlFor="project-command-overrides">
          Your overrides
        </label>
        <p className="settings-prose">
          JSON with the file’s fields. A field here replaces the file’s in your worktrees only.
          Everyone who can see a task can read what you type here, so leave out tokens and
          passwords.
        </p>
        <Textarea
          id="project-command-overrides"
          aria-label={`Command overrides for ${name}`}
          className="font-mono md:type-secondary"
          rows={5}
          spellCheck={false}
          placeholder={EXAMPLE}
          disabled={saved === null || busy}
          value={text}
          onChange={(event) => {
            setDraft(event.target.value)
            setError(null)
          }}
        />
        {error && (
          <p className="settings-prose text-destructive" role="alert">
            {error}
          </p>
        )}
        {changed && (
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={save}>
              Save
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                setDraft(null)
                setError(null)
              }}
            >
              Cancel
            </Button>
          </div>
        )}
      </div>
      <Row
        label="Approved versions"
        description={
          approvals === 0
            ? 'You have not approved this project’s commands.'
            : `You approved ${approvals} ${approvals === 1 ? 'version' : 'versions'}. Each runs without asking again.`
        }
      >
        <Button
          variant="outline"
          size="sm"
          disabled={approvals === 0 || busy}
          onClick={() =>
            void run(
              () =>
                submitNow(
                  trpc,
                  'projectCommands.forgetApprovals',
                  { repoId },
                  { action: 'forget your approvals' },
                ),
              'Approvals removed',
            )
          }
        >
          Forget
        </Button>
      </Row>
    </Section>
  )
}
