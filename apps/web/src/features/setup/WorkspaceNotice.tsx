import { type WorkspaceNoticeState, workspaceNotice } from '@podium/client-core/live-connection'
import { buttonVariants } from '@/components/ui/button'
import { openInSystemBrowser } from '@/lib/nativeDesktop'
import { SetupPage } from './SetupPage'

export function WorkspaceNotice({
  notice,
  workspace,
}: {
  notice: WorkspaceNoticeState
  workspace?: string
}) {
  const copy = workspaceNotice(notice.refusal)
  const { settingsUrl } = notice
  return (
    <SetupPage wordmark title={copy.title} description={copy.detail}>
      <div role="status" className="flex flex-col gap-3">
        {workspace && (
          <p className="font-mono type-secondary break-all text-text-dim">{workspace}</p>
        )}
        {copy.message && (
          <p className="type-primary whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
            {copy.message}
          </p>
        )}
        {copy.retry && <p className="type-secondary text-muted-foreground">{copy.retry}</p>}
      </div>
      {settingsUrl && (
        <a
          data-pressable
          className={buttonVariants({ size: 'lg' })}
          href={settingsUrl}
          onClick={(event) => {
            if (openInSystemBrowser(settingsUrl)) event.preventDefault()
          }}
        >
          Workspace settings
        </a>
      )}
    </SetupPage>
  )
}
