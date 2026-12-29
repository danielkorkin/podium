import { identityText } from '@podium/client-graph/credential-facts'
import type { CredentialView } from '@podium/model'
import { observer } from 'mobx-react-lite'
import type { JSX } from 'react'
import { useCallback } from 'react'
import { FoundLoginSwitch } from '@/features/credentials/found-login-controls'
import { useSettingsRecords } from '@/features/settings/record-readers'

import { useSettingsTrpc } from '@/features/settings/stable-access'

/**
 * ONBOARDING'S D11 STEP (POD-6301; September addendum §5): every account Podium
 * detected on the person's machines, each with its own unticked box. The same
 * box is in Settings → Credentials for logins found later. Nothing renders while
 * no account with a known identity was detected.
 */
const credentialKey = (view: CredentialView) => view.id as string

export const OnboardingAccountChoices = observer(
  function OnboardingAccountChoices(): JSX.Element | null {
    const trpc = useSettingsTrpc()
    const readAccounts = useCallback(() => trpc.credentials.list.query(), [trpc])
    const { request, reload } = useSettingsRecords('credential', readAccounts, credentialKey)
    const detected = ((request?.models ?? []) as unknown as CredentialView[]).filter(
      (view) => view.access === 'owner' && view.nativeLogin?.useOnMyMachines !== undefined,
    )
    if (detected.length === 0) return null
    return (
      <section
        aria-label="Detected accounts"
        className="mt-4 overflow-hidden rounded-xl border border-border-strong bg-engraved"
      >
        <h2 className="px-6 pt-4 pb-1 type-secondary font-medium text-muted-foreground">
          Accounts on your machines
        </h2>
        {detected.map((account, index) => (
          <div
            key={account.id}
            className={
              index < detected.length - 1 ? 'border-b border-border px-6 pt-3' : 'px-6 pt-3'
            }
          >
            <p className="pb-2 type-primary font-medium text-foreground">
              {account.label}
              {identityText(account) ? (
                <span className="ml-2 font-normal text-muted-foreground">
                  {identityText(account)}
                </span>
              ) : null}
            </p>
            <FoundLoginSwitch
              view={account}
              commands={trpc.credentials}
              reload={() => void reload()}
            />
          </div>
        ))}
      </section>
    )
  },
)
