import { sandboxElapsed } from '@podium/client-core/cloud-place'
import type { startLine } from '@podium/client-graph/sandbox-view'
import { AlertCircle, Clock, Moon } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useClock } from '@/lib/clock-hooks'

function Elapsed({ since }: { since: string | null }) {
  const now = useClock(1000)
  const [first] = useState(now)
  const elapsed = sandboxElapsed(now, since, first)
  return (
    <span
      aria-hidden="true"
      className="min-w-[4ch] text-right font-mono text-[11px] tabular-nums text-muted-foreground"
    >
      {elapsed}s
    </span>
  )
}

export function SandboxStartLine({
  line,
  retry,
  busy,
  instead,
  putToSleep,
  cancel,
  signIn,
}: {
  line: ReturnType<typeof startLine>
  retry?: () => void
  busy?: boolean
  instead?: ReactNode
  putToSleep?: () => void
  cancel?: () => void
  signIn?: (label: string) => ReactNode
}) {
  if (!line) return null
  if (line.needsSignIn)
    return (
      <div
        role="status"
        className="flex min-h-7 flex-wrap items-center gap-2 text-xs text-text-dim"
      >
        {signIn?.(line.label) ?? line.label}
      </div>
    )
  return (
    <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-dim max-sm:[&>button]:min-h-9">
      <span
        role={line.failure ? 'alert' : 'status'}
        className="inline-flex min-w-0 items-center gap-1.5"
      >
        {line.failure ? (
          <AlertCircle aria-hidden="true" size={13} className="shrink-0 text-destructive" />
        ) : line.waiting ? (
          <Clock size={13} className="shrink-0" aria-hidden="true" />
        ) : line.since !== undefined ? (
          <Spinner size={12} />
        ) : (
          <Moon size={13} aria-hidden="true" />
        )}
        <span className={line.since !== undefined && !line.failure ? 'min-w-[14ch]' : undefined}>
          {line.label}
          {line.failure && <span className="text-destructive"> · {line.failure}</span>}
        </span>
      </span>
      {line.waiting ? (
        <>
          {line.offerSleep && (
            <Button size="xs" variant="outline" disabled={busy} onClick={putToSleep}>
              Put one to sleep
            </Button>
          )}
          {instead}
          <Button size="xs" variant="ghost" disabled={busy} onClick={cancel}>
            Cancel
          </Button>
        </>
      ) : line.failure ? (
        <>
          <Button size="xs" variant="outline" disabled={busy} onClick={retry}>
            Retry
          </Button>
          {instead}
        </>
      ) : (
        line.since !== undefined && <Elapsed since={line.since} />
      )}
    </div>
  )
}
