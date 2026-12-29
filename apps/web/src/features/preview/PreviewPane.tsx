import { useReplica, useRequestClient, useSocketHub } from '@podium/client-core/react'
import { replicaAnswerMachines } from '@podium/client-graph/answer-refresh'
import {
  appStatus,
  PORTS_UNAVAILABLE,
  PreviewView,
  typedPort,
} from '@podium/client-graph/preview-view'
import { observer } from '@podium/client-graph/react'
import type { MachineId } from '@podium/model/browser'
import { isWebKitAgent } from '@podium/protocol'
import { ArrowUpRight, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { type JSX, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { Trpc } from '@/app/trpc'
import { GuardedFrame } from '@/components/GuardedFrame'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ProjectCommandsReviewDialog } from '@/features/issues/issue-page/ProjectCommandsReviewDialog'
import { nativeDesktopBridge } from '@/lib/nativeDesktop'

/**
 * What an app in the frame may do. It keeps its own origin, which is never Podium's. It opens no
 * windows and moves no page but its own: in Safari a page outside the frame could plant Podium's
 * sign-in cookie (apps/server/src/modules/preview/listener.ts).
 */
const FRAME_ALLOWS =
  'allow-scripts allow-same-origin allow-forms allow-modals allow-downloads' as const

/** A checkout's running app, inside Podium (POD-16; docs/live-previews.md). */
export const PreviewPane = observer(function PreviewPane({
  root,
  machineId,
}: {
  root: string
  machineId?: MachineId
}): JSX.Element {
  const hub = useSocketHub()
  const replica = useReplica()
  const trpc = useRequestClient<Trpc>()
  const view = useMemo(
    () =>
      new PreviewView(root, machineId, {
        hub,
        machines: replicaAnswerMachines(replica),
        open: async (input) => await trpc.previews.open.mutate(input),
        run: async (input) => await trpc.previews.run.mutate(input),
      }),
    [hub, replica, trpc, root, machineId],
  )
  useEffect(() => {
    view.open()
    return () => view.close()
  }, [view])

  const frame = useRef<HTMLIFrameElement>(null)
  const { chosen, shown } = view
  if (!chosen) return <PortList view={view} />

  const desktop = nativeDesktopBridge()?.platform
  const webKit = isWebKitAgent(navigator.userAgent)
  // On Linux a frame's native calls cannot be told from the window's, so the app goes outside.
  const framed = desktop !== 'linux'
  // The server refuses it there; the desktop app opens the person's own browser instead.
  const ownTab = !(shown?.thisComputerOnly && webKit && !desktop)
  const source = view.found.find((port) => port.port === chosen.port)
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-card" data-testid="preview-pane">
      <div className="flex h-10 flex-none items-center gap-1 border-border border-b px-2">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="All ports"
          title="All ports"
          onClick={() => view.leave()}
        >
          <ChevronLeft />
        </Button>
        <span className="min-w-0 flex-1 truncate px-1 text-[13px]">
          <span className="font-mono text-text-strong">localhost:{chosen.port}</span>
          {source?.process ? (
            <span className="ml-2 text-muted-foreground">{source.process}</span>
          ) : null}
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Reload"
          title="Reload"
          onClick={() => view.reload()}
        >
          <RefreshCw />
        </Button>
        {shown && ownTab ? (
          <Button
            variant="ghost"
            size="sm"
            nativeButton={false}
            render={
              // biome-ignore lint/a11y/useAnchorContent: Button gives it its content.
              <a href={shown.url} target="_blank" rel="noopener noreferrer" />
            }
          >
            Open in browser
            <ArrowUpRight />
          </Button>
        ) : null}
      </div>
      {shown && framed ? (
        <p className="flex-none border-border border-b px-3 py-1.5 text-muted-foreground text-xs">
          Links that open a new window are blocked here.
          {webKit
            ? shown.thisComputerOnly
              ? ' An app’s own sign-in does not last here either. Use Chrome or Firefox for both.'
              : ' An app’s own sign-in may not last here either. Open it in the browser for both.'
            : ' Open it in the browser to use them.'}
        </p>
      ) : null}
      {shown && framed ? (
        <GuardedFrame frame={frame} load={`${shown.url} ${view.loads}`}>
          {(tabIndex) => (
            <iframe
              ref={frame}
              tabIndex={tabIndex}
              title={`App on port ${chosen.port}`}
              src={shown.url}
              sandbox={FRAME_ALLOWS}
              referrerPolicy="no-referrer"
              className="min-h-0 w-full flex-1 border-0 bg-white"
              data-testid="preview-frame"
            />
          )}
        </GuardedFrame>
      ) : shown ? (
        <Message>On Linux, previews open in your browser.</Message>
      ) : view.refused ? (
        <Message>
          <span role="alert">{view.refused}</span>
          <Button variant="outline" size="sm" onClick={() => view.reload()}>
            Try again
          </Button>
        </Message>
      ) : view.opening ? (
        <Message>Opening the app…</Message>
      ) : (
        <Message>
          This preview ended.
          <Button variant="outline" size="sm" onClick={() => view.reload()}>
            Open it again
          </Button>
        </Message>
      )}
    </div>
  )
})

function Message({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-[13px] text-muted-foreground">
      {children}
    </div>
  )
}

/** The project's own `run` command: allow it, start it, stop it, read what it says. */
const ProjectAppSection = observer(function ProjectAppSection({
  view,
}: {
  view: PreviewView
}): JSX.Element | null {
  const [reading, setReading] = useState(false)
  const { app, runnable, review, runProblem, runBusy } = view
  const running = app?.state === 'running'
  if (!app && !runnable && !runProblem) return null
  return (
    <section className="flex flex-col gap-2" data-testid="preview-project-app">
      <div className="flex min-h-8 items-center gap-3">
        <h2 className="min-w-0 flex-1 font-medium text-[14px] text-text-strong">
          Project app
          {app ? (
            <span className="ml-2 font-normal text-[13px] text-muted-foreground">
              {appStatus(app)}
            </span>
          ) : null}
        </h2>
        {running ? (
          <Button variant="outline" size="sm" disabled={runBusy} onClick={() => view.stop()}>
            Stop
          </Button>
        ) : review ? (
          <Button size="sm" disabled={runBusy} onClick={() => setReading(true)}>
            Review commands
          </Button>
        ) : runnable ? (
          <Button size="sm" disabled={runBusy} onClick={() => view.start()}>
            {app ? 'Start again' : 'Run app'}
          </Button>
        ) : null}
      </div>
      {runProblem ? (
        <p role="alert" className="text-[13px] text-destructive">
          {runProblem}
        </p>
      ) : review && !running ? (
        <p className="text-[13px] text-muted-foreground">
          This project’s commands wait for your approval before they run.
        </p>
      ) : running ? (
        <p className="text-[13px] text-muted-foreground">Closing this tab does not stop it.</p>
      ) : null}
      {app?.output ? (
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border/60 bg-muted/40 px-3 py-2 font-mono text-[12px]">
          {app.output}
        </pre>
      ) : null}
      {reading && review ? (
        <ProjectCommandsReviewDialog
          review={review}
          approveLabel="Allow and run app"
          onClose={() => setReading(false)}
          onApprove={() => {
            setReading(false)
            view.start(review.hash)
          }}
        />
      ) : null}
    </section>
  )
})

const PortList = observer(function PortList({ view }: { view: PreviewView }): JSX.Element {
  const [typed, setTyped] = useState('')
  const port = typedPort(typed)
  const { ports, found } = view
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col items-center overflow-y-auto bg-card px-6 py-12"
      data-testid="preview-ports"
    >
      <div className="flex w-full max-w-[420px] flex-col gap-6">
        <ProjectAppSection view={view} />
        <section className="flex flex-col gap-2">
          <h2 className="font-medium text-[14px] text-text-strong">Running apps</h2>
          {found.length > 0 ? (
            <ul className="overflow-hidden rounded-lg border border-border">
              {found.map((app) => (
                <li key={app.port} className="border-border border-b last:border-b-0">
                  <button
                    data-pressable
                    type="button"
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-[13px] hover:bg-secondary/60"
                    onClick={() => view.show({ port: app.port, how: 'detected' })}
                  >
                    <span className="font-mono text-text-strong">localhost:{app.port}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {app.process}
                    </span>
                    <ChevronRight size={14} aria-hidden="true" className="text-muted-foreground" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-muted-foreground">
              {ports === undefined
                ? 'Looking for running apps…'
                : ports.state === 'unavailable'
                  ? PORTS_UNAVAILABLE[ports.reason]
                  : 'None yet. Start a dev server in this checkout and it appears here.'}
            </p>
          )}
        </section>
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (port !== undefined) view.show({ port, how: 'typed' })
          }}
        >
          <label htmlFor="preview-port" className="font-medium text-[14px] text-text-strong">
            Another port
          </label>
          <div className="flex gap-2">
            <Input
              id="preview-port"
              value={typed}
              inputMode="numeric"
              autoComplete="off"
              placeholder="e.g. 3000"
              onChange={(event) => setTyped(event.target.value)}
            />
            <Button type="submit" variant="outline" disabled={port === undefined}>
              Open
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">
            For an app Podium does not find, such as one in Docker.
          </p>
        </form>
      </div>
    </div>
  )
})
