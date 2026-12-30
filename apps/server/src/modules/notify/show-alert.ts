import { asSessionId } from '@podium/model'
import type { SessionStore } from '../../store'
import { issueOfSource, needOf } from './needs-you'
import type { NotifyService } from './service'

/** Show in their person's browsers the need an `attention` signal names, if it still stands. */
export async function showAlert(
  store: SessionStore,
  notify: Pick<NotifyService, 'notifyBrowsers'>,
  name: string,
): Promise<void> {
  const at = name.indexOf(' ')
  if (at < 0) return
  const source = name.slice(0, at)
  const need = await needOf(store, source)
  if (!need || need.event !== name.slice(at + 1) || need.snoozedUntil !== undefined) return
  const issueId = issueOfSource(source)
  await notify.notifyBrowsers(
    need.ownerUserId,
    issueId ? { issueId } : { sessionId: asSessionId(source) },
    need.notice,
  )
}
