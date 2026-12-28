import { useCommands } from '@podium/client-core/react'
import { endSentTask, readSentTasks } from '@podium/client-core/sent-task'
import { NEW_TASK_SENT_KEY } from '@podium/client-core/ui-state'
import { reaction } from 'mobx'
import { useEffect } from 'react'
import { useUiState } from '../client/hooks'
import { useMobilePool } from '../client/mobile-pool'
import type { MobileTrpc } from '../client/trpc'
import { usePoolPreference } from '../hooks/mobile-preferences'

/**
 * A CANCELLED START GIVES ITS TEXT BACK (POD-62), whichever device cancelled it: watches the
 * starts this phone sent while my agent rules could choose, until each one ends. Mounted once,
 * beside the routes, so it also sees a start end while another screen is up.
 */
export function CancelledStarts(): null {
  const ui = useUiState()
  const pool = useMobilePool()
  const raw = usePoolPreference(NEW_TASK_SENT_KEY)
  const { killSession } = useCommands<MobileTrpc>().sessions
  useEffect(() => {
    if (!pool) return
    const stops = readSentTasks(raw).flatMap(({ draft, cancelled }) => {
      const sessionId = draft.createSessionId
      if (cancelled || !sessionId) return []
      return reaction(
        () => {
          const launch = pool.sessionObject(sessionId).launch
          return launch && !launch.inFlight ? launch.status : undefined
        },
        (status) => {
          if (status === undefined) return
          endSentTask(ui, draft, status === 'cancelled')
          // Nothing started: its placeholder goes.
          if (status === 'cancelled') void killSession(sessionId)
        },
        { fireImmediately: true },
      )
    })
    return () => {
      for (const stop of stops) stop()
    }
  }, [pool, raw, ui, killSession])
  return null
}
