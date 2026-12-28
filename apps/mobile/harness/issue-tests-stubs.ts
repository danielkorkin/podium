/** What the test results harness has no app around it for. */
import type { MobxPool } from '@podium/client-graph/pool'

export * from '../../../packages/client-core/src/react'

let held: MobxPool | null = null
export const showPool = (pool: MobxPool): void => {
  held = pool
}
export const useMobilePool = (): MobxPool | null => held
const nothing = async (): Promise<void> => {}
export const useCommands = () => ({
  sessions: { runTests: nothing, cancelEffect: nothing, dismissEffect: nothing },
})
export const router = { push: nothing }
