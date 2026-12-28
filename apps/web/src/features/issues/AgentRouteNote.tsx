import { type AgentRoute, agentRouteText } from '@podium/model/browser'
import { observer } from 'mobx-react-lite'
import type { JSX } from 'react'

/** Which agent rule chose a session's agent, or why none did (POD-12). */
export const AgentRouteNote = observer(function AgentRouteNote({
  session,
  className = '',
}: {
  session: { readonly agentRoute?: AgentRoute | undefined }
  className?: string
}): JSX.Element | null {
  if (!session.agentRoute) return null
  const text = agentRouteText(session.agentRoute)
  return (
    <p
      data-testid="agent-route"
      title={text}
      className={`line-clamp-2 text-[11px] leading-snug text-muted-foreground ${className}`}
    >
      {text}
    </p>
  )
})
