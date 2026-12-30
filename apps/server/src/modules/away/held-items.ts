/**
 * WHAT IS KEPT FOR THE PERSON FOLLOWS ITS PROMPT (POD-248). A permission's hook can stop waiting
 * while its entry is open: then only the terminal answers it, and the entry offers nothing else.
 */
import type { SessionStore } from '../../store'
import type { InteractionRow } from '../../store/interactions'
import type { OverseerEntryRow, OverseerRunRow } from '../../store/overseer'
import { describeAsk } from '../interactions/answers'
import { specOf, wayToAnswer } from './prompts'

/** The entries that keep this prompt for the person. Their time away may be over. */
async function itemsOf(
  store: SessionStore,
  row: InteractionRow,
): Promise<{ run: OverseerRunRow | undefined; items: OverseerEntryRow[] }> {
  const owner = (await store.sessions.getSession(row.sessionId))?.ownerUserId
  const run = owner ? await store.overseer.newestRun(owner) : undefined
  const items = run ? await store.overseer.openItems(run) : []
  return { run, items: items.filter((item) => item.promptId === row.id) }
}

/** The way this prompt is answered changed: what is kept for the person offers what works now. In
 *  the transaction of the change. */
export async function itemFollows(store: SessionStore, id: string): Promise<void> {
  const ask = await store.interactions.get(id)
  const row = ask && (await store.sessions.getSession(ask.sessionId))
  if (!ask || !row) return
  for (const item of (await itemsOf(store, ask)).items)
    await store.overseer.setWayToAnswer(item.id, wayToAnswer({ id, row, ask }))
}

/** The log of the time away says that the terminal decided this one, and not Podium. In the
 *  transaction that closes the ask. */
export async function logAnsweredInTerminal(
  store: SessionStore,
  row: InteractionRow,
  at: string,
): Promise<void> {
  const { run, items } = await itemsOf(store, row)
  for (const item of items) await store.overseer.settle(item.id, { state: 'cleared', at })
  if (!run || run.endedAt !== null) return
  await store.overseer.append(
    run,
    {
      kind: 'noted',
      body: `Answered in the terminal, not by Podium: ${describeAsk(specOf(row))}`,
      sessionId: row.sessionId,
      promptId: row.id,
    },
    at,
  )
}
