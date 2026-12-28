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

/** The same in the pane of the session that is starting (POD-59), and its wait for setup. */
export const SessionChoosingAgentNote = observer(function SessionChoosingAgentNote({
  sessionId,
}: {
  sessionId: SessionId
}): JSX.Element | null {
  const session = useWorklistPool()?.sessionObject(sessionId)
  const start = session?.choosingAgent
  if (start) return <ChoosingAgent start={start} className="px-3 py-1.5" />
  const setup = session?.waitsForSetup
  return setup ? <ChoosingAgent start={setup} words={SETUP} className="px-3 py-1.5" /> : null
})

const CHOOSING = {
  id: 'choosing-agent',
  waiting: 'Choosing an agent with your written rules…',
  cancelling: 'Cancelling the start…',
  cancel: 'Cancel start',
}
/** The start waits for the project's setup (POD-18); without it, the agent starts at once. */
const SETUP = {
  id: 'waits-for-setup',
  waiting: 'The agent starts when project setup is finished…',
  cancelling: 'Cancelling project setup…',
  cancel: 'Start without setup',
}

const ChoosingAgent = observer(function ChoosingAgent({
  start,
  words = CHOOSING,
  className,
}: {
  start: EffectModel
  words?: typeof CHOOSING
  className: string
}): JSX.Element {
  const commands = useCommands<Trpc>().sessions
  const [asked, setAsked] = useState<string>()
  const cancelling = asked === start.id || start.cancelRequested
  return (
    <div
      data-testid={words.id}
      className={`flex items-center gap-2 text-[12px] text-muted-foreground ${className}`}
    >
      <LoaderCircle size={12} className="animate-spin" aria-hidden="true" />
      <span role="status" className="min-w-0 flex-1">
        {cancelling ? words.cancelling : words.waiting}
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
        {words.cancel}
      </Button>
    </div>
  )
})
