import { useCommands } from '@podium/client-core/react'
import type { EffectModel } from '@podium/client-graph/models'
import type { IssueId, SessionId } from '@podium/model/browser'
import { LoaderCircle } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { type JSX, useState } from 'react'
import { toast } from 'sonner'
import { useWorklistPool } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'

/** A start of this task is waiting while my written rules are read (POD-12); it can be cancelled. */
export const ChoosingAgentNote = observer(function ChoosingAgentNote({
  issueId,
}: {
  issueId: IssueId
}): JSX.Element | null {
  const start = useWorklistPool()?.issueObject(issueId).choosingAgent
  return start ? <ChoosingAgent start={start} className="mb-2" /> : null
})

/** The same in the pane of the session that is starting (POD-59). */
export const SessionChoosingAgentNote = observer(function SessionChoosingAgentNote({
  sessionId,
}: {
  sessionId: SessionId
}): JSX.Element | null {
  const start = useWorklistPool()?.sessionObject(sessionId).choosingAgent
  return start ? <ChoosingAgent start={start} className="px-3 py-1.5" /> : null
})

const ChoosingAgent = observer(function ChoosingAgent({
  start,
  className,
}: {
  start: EffectModel
  className: string
}): JSX.Element {
  const commands = useCommands<Trpc>().sessions
  const [asked, setAsked] = useState<string>()
  const cancelling = asked === start.id || start.cancelRequested
  return (
    <div
      data-testid="choosing-agent"
      className={`flex items-center gap-2 text-[12px] text-muted-foreground ${className}`}
    >
      <LoaderCircle size={12} className="animate-spin" aria-hidden="true" />
      <span role="status" className="min-w-0 flex-1">
        {cancelling ? 'Cancelling the start…' : 'Choosing an agent with your written rules…'}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={cancelling}
        onClick={() => {
          setAsked(start.id)
          void commands.cancelEffect(start.id).catch((error: unknown) => {
            setAsked(undefined)
            toast.error(error instanceof Error ? error.message : String(error))
          })
        }}
      >
        Cancel start
      </Button>
    </div>
  )
})
