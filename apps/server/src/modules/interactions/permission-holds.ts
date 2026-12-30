/**
 * THE END OF A PERMISSION HOOK'S WAIT, AS THE SERVER DECIDES IT (POD-248).
 *
 * A daemon keeps a permission hook waiting only for a person who is away. Once they are back, or
 * their end time passed, nothing is decided for them: the ask is the terminal's alone from that
 * commit, an answer still on its way to the machine is taken back, and the machine is told to end
 * the hook with no decision. The daemon also ends it by itself at the end time it was given.
 */
import type { UserId } from '@podium/model'
import { type InteractionAskSpec, isPermissionHookAsk, PERMISSION_RELEASE } from '@podium/protocol'
import type { SessionStore } from '../../store'
import type { InteractionRow } from '../../store/interactions'
import { isAwayNow } from '../away/actor'
import { cancelMachineCommand } from '../machine-commands'
import { SYSTEM_INBOX_PRINCIPAL } from '../sessions/inbox'
import {
  answerCommandId,
  answerMachineOf,
  orderAnswerCommand,
  releaseCommandId,
} from './answer-command'
import { describeAsk } from './answers'
import { PERMISSION_IN_TERMINAL } from './service'

/** End every wait of this person's sessions, unless they are away. In the caller's transaction;
 *  safe to repeat. */
export async function endHoldsUnlessAway(
  store: SessionStore,
  userId: UserId,
  now = Date.now(),
): Promise<void> {
  if (await isAwayNow(store, userId, now)) return
  for (const row of await store.interactions.listOnFeed()) {
    if (!isPermissionHookAsk(row.id) || row.answerable !== 'structured') continue
    // What the person answered themself is still theirs.
    if (row.status === 'answered' && row.answeredBy === 'human') continue
    if ((await store.sessions.getSession(row.sessionId))?.ownerUserId !== userId) continue
    if (row.status === 'answered')
      await cancelMachineCommand(store, answerCommandId(row.id), { now })
    await store.interactions.retarget(row.id, PERMISSION_IN_TERMINAL)
    const machineId = await answerMachineOf(store, row.sessionId)
    if (machineId === undefined) continue
    await orderAnswerCommand(store, {
      id: releaseCommandId(row.id),
      row,
      answer: PERMISSION_RELEASE,
      answeredBy: 'policy',
      answeredAt: new Date(now).toISOString(),
      principal: SYSTEM_INBOX_PRINCIPAL,
      machineId,
      now,
    })
  }
}

/** The log of the time away says that the terminal decided this one, and not Podium. In the
 *  transaction that closes the ask. */
export async function logAnsweredInTerminal(
  store: SessionStore,
  row: InteractionRow,
  at: string,
): Promise<void> {
  const owner = (await store.sessions.getSession(row.sessionId))?.ownerUserId
  const run = owner ? await store.overseer.openRun(owner) : undefined
  if (!run) return
  const spec = { kind: row.kind, payload: row.payload } as InteractionAskSpec
  for (const item of await store.overseer.openItems(run))
    if (item.promptId === row.id) await store.overseer.settle(item.id, { state: 'cleared', at })
  await store.overseer.append(
    run,
    {
      kind: 'noted',
      body: `Answered in the terminal, not by Podium: ${describeAsk(spec)}`,
      sessionId: row.sessionId,
      promptId: row.id,
    },
    at,
  )
}
