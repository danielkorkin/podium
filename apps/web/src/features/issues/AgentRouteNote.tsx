import { type AgentRoute, agentRouteText } from '@podium/model/browser'
import { Route } from 'lucide-react'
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

/** The same in an open session's header: the short answer, the full one on hover. */
export const AgentRouteChip = observer(function AgentRouteChip({
  route,
}: {
  route: AgentRoute | undefined
}): JSX.Element | null {
  if (!route) return null
  const text = agentRouteText(route)
  return (
    <span
      data-testid="agent-route-chip"
      title={text}
      className="inline-flex min-w-0 max-w-[10rem] items-center gap-1 text-[12px] text-muted-foreground"
    >
      <Route size={12} className="flex-none" aria-hidden="true" />
      <span className="sr-only">{text}</span>
      <span className="truncate" aria-hidden="true">
        {route.by === 'default' ? 'Default agent' : `Rule: ${route.profile}`}
      </span>
    </span>
  )
})
