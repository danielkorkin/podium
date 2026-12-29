import { useRequestClient } from '@podium/client-core/react'
import { sessionCredentialChoices } from '@podium/client-graph/session-credential-facts'
import type { AgentRuntimeState, SessionId } from '@podium/model/browser'
import { observer } from 'mobx-react-lite'
import { createContext, type JSX, useContext, useState } from 'react'
import type { Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import {
  type ChipSession,
  SwitchCredentialMenu,
  useSwitchCredential,
} from '@/features/credentials/session/SessionCredentialChip'
import {
  useHarnessAccepts,
  useSessionCredentials,
} from '@/features/credentials/session/use-session-credentials'

/** The offer for a used-up plan is on screen above the chat, with its own ways on (POD-20). */
export const LimitOfferShownContext = createContext(false)

/** Failures another account gets past. */
const ACCOUNT_ERRORS: ReadonlySet<string> = new Set([
  'rate_limit',
  'usage_limit',
  'billing_error',
  'authentication',
])

/** The ways on from a stopped agent, by what stopped it. */
export function agentErrorWays(
  state: AgentRuntimeState | undefined,
  status: string | undefined,
): { retry: boolean; switchAccount: boolean } {
  // Only a running harness can take the retry; a stopped one has its own Resume.
  if (state?.phase !== 'errored' || (status !== 'live' && status !== 'starting'))
    return { retry: false, switchAccount: false }
  const account = ACCOUNT_ERRORS.has(state.error?.class ?? '')
  return { retry: state.error?.retryable !== false || !account, switchAccount: account }
}

/** What a person can press when an agent stopped on an error. */
export const AgentErrorActions = observer(function AgentErrorActions({
  session,
}: {
  session: ChipSession
}): JSX.Element | null {
  const limitOfferShown = useContext(LimitOfferShownContext)
  const { retry, switchAccount } = agentErrorWays(session.agentState, session.status)
  if (limitOfferShown)
    return (
      <p className="m-0 type-secondary text-muted-foreground">
        The notice at the top of this session shows how to go on.
      </p>
    )
  if (!retry && !switchAccount) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {retry && <TryAgain sessionId={session.sessionId as SessionId} />}
      {switchAccount && <SwitchAccount session={session} />}
    </div>
  )
})

/** Asks the server to carry the stopped turn on (`sessions.continue`): it acts only
 *  while the agent is stopped on an error, and once for each failed turn. */
function TryAgain({ sessionId }: { sessionId: SessionId }): JSX.Element {
  const trpc = useRequestClient<Trpc>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const retry = async (): Promise<void> => {
    setPending(true)
    setError(null)
    try {
      const sent = await trpc.sessions.continue.mutate({ sessionId })
      if (!sent.ok) setError(sent.reason ?? "Couldn't try again. Send a message instead.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        data-testid="agent-error-retry"
        pending={pending}
        pendingLabel="Trying…"
        onClick={() => void retry()}
      >
        Try again
      </Button>
      {error && (
        <span role="alert" className="order-last basis-full type-secondary text-destructive">
          {error}
        </span>
      )}
    </>
  )
}

const SwitchAccount = observer(function SwitchAccount({
  session,
}: {
  session: ChipSession
}): JSX.Element | null {
  const credentials = useSessionCredentials()
  const acceptsOf = useHarnessAccepts(session.machineId)
  const onSwitch = useSwitchCredential(session, credentials.views, credentials.reload)
  if (!session.agentKind || session.agentKind === 'shell') return null
  const accepts = acceptsOf(session.agentKind)
  // A menu holding only the account that just failed is not a way on.
  const current = session.credentialId ?? null
  const another =
    current !== null ||
    (credentials.views !== undefined &&
      session.machineId !== undefined &&
      sessionCredentialChoices({
        views: credentials.views,
        accepts,
        machineId: session.machineId,
        custodianOf: credentials.custodianOf,
      }).some((choice) => choice.disabled === undefined))
  if (!another) return null
  return (
    <SwitchCredentialMenu
      session={session}
      views={credentials.views}
      accepts={accepts}
      custodianOf={credentials.custodianOf}
      onSwitch={onSwitch}
      trigger={
        <Button type="button" size="sm" variant="outline" data-testid="agent-error-switch">
          Switch account
        </Button>
      }
    />
  )
})
