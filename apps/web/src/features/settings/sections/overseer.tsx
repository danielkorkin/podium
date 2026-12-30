/** SETTINGS > OVERSEER (POD-165): away mode, what happens with prompts meanwhile, the standing
 *  instructions, the push, and the commands the person approved for monitors. */
import {
  ACCEPT_HARD_TO_UNDO,
  ALWAYS_WAITS,
  AWAY_CHOICE_LABEL,
  AWAY_KIND_COPY,
  MORE_CAREFUL_WINS,
} from '@podium/client-graph/overseer-copy'
import { observer } from '@podium/client-graph/react'
import { AWAY_CHOICES, AWAY_PROMPT_KINDS, MAX_AWAY_INSTRUCTIONS } from '@podium/model/browser'
import { submitNow } from '@podium/protocol'
import { spellOutUnseen } from '@podium/protocol/command-status'
import type { PodiumSettings } from '@podium/runtime'
import { type JSX, useCallback, useEffect, useState } from 'react'
import type { Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import { InlineError, LoadingState } from '@/components/ui/states'
import { Textarea } from '@/components/ui/textarea'
import { useSettingsTrpc } from '@/features/settings/stable-access'
import { SettingsPageSection } from '../settings-anchors'
import { settingsReceipt } from '../settings-receipt'
import { Section, SelectRow, SwitchRow } from './shared'

const CHOICES = AWAY_CHOICES.map((value) => ({ value, label: AWAY_CHOICE_LABEL[value] }))
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

interface Props {
  settings: PodiumSettings
  patch: (patch: Partial<PodiumSettings>) => void
}

export const OverseerSection = observer(function OverseerSection({
  settings,
  patch,
}: Props): JSX.Element {
  const { away, notifications } = settings
  const setAway = (part: Partial<PodiumSettings['away']>) => patch({ away: { ...away, ...part } })
  return (
    <>
      <SettingsPageSection id="overseer">
        <Section title="While you are away">
          <SwitchRow
            setting="away.enabled"
            label="Away mode"
            description="While it is on, Podium answers prompts by the choices below, those already waiting included, and an Overseer keeps your idle agents working. Uses tokens until you turn it off."
            value={away.enabled}
            onChange={(enabled) => setAway({ enabled })}
          />
          <SwitchRow
            setting="notifications.notices.overseerBlocked"
            label="Tell me when work is blocked on me"
            description="A push at most every 15 minutes. The same switch is in Notifications."
            value={notifications.notices.overseerBlocked}
            onChange={(overseerBlocked) =>
              patch({
                notifications: {
                  ...notifications,
                  notices: { ...notifications.notices, overseerBlocked },
                },
              })
            }
          />
        </Section>
      </SettingsPageSection>
      <SettingsPageSection id="overseer-policy">
        <Section title="When an agent asks" hint={ALWAYS_WAITS}>
          {AWAY_PROMPT_KINDS.map((kind) => (
            <SelectRow
              key={kind}
              setting={`away.policy.${kind}`}
              label={AWAY_KIND_COPY[kind].label}
              description={
                kind === 'hardToUndo' && away.policy.hardToUndo === 'accept'
                  ? `${AWAY_KIND_COPY[kind].description} ${ACCEPT_HARD_TO_UNDO}`
                  : AWAY_KIND_COPY[kind].description
              }
              value={away.policy[kind]}
              options={CHOICES}
              onChange={(choice) => setAway({ policy: { ...away.policy, [kind]: choice } })}
            />
          ))}
          <p className="settings-list-note settings-prose">{MORE_CAREFUL_WINS}</p>
        </Section>
      </SettingsPageSection>
      <SettingsPageSection id="overseer-instructions">
        <StandingInstructions
          saved={away.instructions}
          onSave={(instructions) => setAway({ instructions })}
        />
      </SettingsPageSection>
      <SettingsPageSection id="overseer-commands">
        <ApprovedCommandsSection />
      </SettingsPageSection>
    </>
  )
})

function StandingInstructions({
  saved,
  onSave,
}: {
  saved: string
  onSave: (text: string) => void
}): JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  const text = draft ?? saved
  return (
    <Section
      title="Standing instructions"
      hint="Every Overseer of yours reads them when it starts."
    >
      <div className="settings-list-note flex flex-col gap-2">
        <Textarea
          aria-label="Standing instructions"
          rows={5}
          maxLength={MAX_AWAY_INSTRUCTIONS}
          placeholder="For example: never merge to main. Prefer finishing open work to starting new work."
          value={text}
          onChange={(event) => setDraft(event.target.value)}
        />
        {draft !== null && draft !== saved && (
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() => {
                onSave(draft)
                setDraft(null)
              }}
            >
              Save
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        )}
      </div>
    </Section>
  )
}

type Approved = Awaited<ReturnType<Trpc['monitorCommands']['approved']['query']>>[number]

const everyLabel = (ms: number): string => {
  const seconds = Math.round(ms / 1000)
  if (seconds % 3600 === 0) return `every ${seconds / 3600} h`
  return seconds % 60 === 0 ? `every ${seconds / 60} min` : `every ${seconds} s`
}

/** What the person approved, also when no monitor of it is left. An agent wrote each command, so
 *  it is drawn as text only. */
export function ApprovedCommandsSection(): JSX.Element {
  const trpc = useSettingsTrpc()
  const [approved, setApproved] = useState<readonly Approved[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const load = useCallback(async () => await trpc.monitorCommands.approved.query(), [trpc])

  useEffect(() => {
    let open = true
    load().then(
      (answer) => open && setApproved(answer),
      (cause) => open && setError(messageOf(cause)),
    )
    return () => {
      open = false
    }
  }, [load])

  const withdraw = async (hash: string) => {
    setBusy(hash)
    setError(null)
    try {
      await submitNow(
        trpc,
        'monitorCommands.withdraw',
        { hash },
        { action: 'withdraw your approval' },
      )
      settingsReceipt('Approval withdrawn')
      setApproved(await load())
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Section
      list
      title="Approved commands"
      hint="Commands you let a monitor run on a machine of yours, again and again. Withdrawing one pauses its monitors."
    >
      {error && (
        <div className="settings-list-note">
          <InlineError>{error}</InlineError>
        </div>
      )}
      {approved === null
        ? !error && <LoadingState inline className="settings-list-note" />
        : approved.length === 0 && (
            <p className="settings-list-note settings-prose">You have not approved any.</p>
          )}
      {approved?.map((one) => (
        <div key={one.hash} className="overseer-approved">
          <div className="min-w-0">
            <code>{spellOutUnseen(one.command)}</code>
            <p className="settings-prose">
              {[
                spellOutUnseen(one.machineName),
                spellOutUnseen(one.folder),
                everyLabel(one.everyMs),
                one.monitors === 0
                  ? 'no monitor uses it now'
                  : `${one.monitors} ${one.monitors === 1 ? 'monitor' : 'monitors'}`,
              ].join(' · ')}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={busy !== null}
            pending={busy === one.hash}
            pendingLabel="Withdrawing…"
            onClick={() => void withdraw(one.hash)}
          >
            Withdraw
          </Button>
        </div>
      ))}
    </Section>
  )
}
