import { useCommands } from '@podium/client-core/react'
import { dropSentTask, giveBackSentTask, readSentTasks } from '@podium/client-core/sent-task'
import { NEW_TASK_SENT_KEY } from '@podium/client-core/ui-state'
import { sentStart, sentStartError } from '@podium/client-graph/sent-start'
import { reaction } from 'mobx'
import { useEffect } from 'react'
import { useUiState } from '../client/hooks'
import { useMobilePool } from '../client/mobile-pool'
import type { MobileTrpc } from '../client/trpc'
import { usePoolPreference } from '../hooks/mobile-preferences'

/**
 * A START THAT DID NOT RUN GIVES ITS TEXT BACK: cancelled on any device (POD-62), or failed
 * (POD-68). Watches the starts this phone sent, until each one ends. Mounted once, beside the
 * routes, so it also sees a start end while another screen is up.
 */
export function CancelledStarts(): null {
  const ui = useUiState()
  const pool = useMobilePool()
  const raw = usePoolPreference(NEW_TASK_SENT_KEY)
  const { killSession } = useCommands<MobileTrpc>().sessions
  useEffect(() => {
    if (!pool) return
    const stops = readSentTasks(raw).flatMap(({ draft, waiting }) => {
      const { createSessionId: sessionId, returnedFrom } = draft
      if (waiting || !sessionId) return []
      const stopEnd = reaction(
        () => sentStart(pool, sessionId),
        (state) => {
          if (state === 'started') dropSentTask(ui, sessionId)
          // The failed session stays, with its error.
          if (state === 'failed') giveBackSentTask(ui, draft, sentStartError(pool, sessionId))
          if (state === 'cancelled') {
            giveBackSentTask(ui, draft)
            // Nothing started: its placeholder goes.
            void killSession(sessionId)
          }
        },
        { fireImmediately: true },
      )
      if (!returnedFrom) return [stopEnd]
      // Sent again: the failed start its text came from has been replaced.
      const stopReplaced = reaction(
        () => sentStart(pool, returnedFrom) === 'failed',
        (failed) => {
          if (failed) void killSession(returnedFrom)
        },
        { fireImmediately: true },
      )
      return [stopEnd, stopReplaced]
    })
    return () => {
      for (const stop of stops) stop()
    }
  }, [pool, raw, ui, killSession])
  return null
}
