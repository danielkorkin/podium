/** The open prompts of a harness's or a test's invented world, through the app's own source. */
import type { PendingInteractionWire } from '@podium/protocol'
import { NOTICE_ENTITIES } from './notice-schema'
import { NOTICE_SOURCE_KEY, NoticeSource } from './notice-source'
import type { MobxPool } from './pool'

export async function showPrompts(
  pool: MobxPool,
  prompts: readonly PendingInteractionWire[],
): Promise<void> {
  const rowsOf = (kind: string) => (kind === 'pendingInteractions' ? prompts : [])
  await pool.sources.ensure(
    NOTICE_SOURCE_KEY,
    NOTICE_ENTITIES,
    () =>
      new NoticeSource({
        replica: {
          rows: rowsOf,
          row: (kind: string, id: string) => rowsOf(kind).find((row) => row.id === id),
          subscribeAddressedBatch: () => () => {},
        },
        outbox: { subscribe: () => () => {}, deadLetters: () => [] },
      } as never),
  )
}
