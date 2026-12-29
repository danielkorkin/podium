/**
 * THE PHONE'S LABS FLAGS: the same synced instance settings the web reads, so an admin's switch
 * on any device moves this with no request. Off until the settings are in the pool.
 */
import { featureEnabled } from '@podium/client-graph/instance-preferences'
import type { FeatureId } from '@podium/protocol'
import { useMobilePoolProjection } from './mobile-pool'

/** Whether feature `id` is on for this install. */
export function useFeature(id: FeatureId): boolean {
  return useMobilePoolProjection((pool) => featureEnabled(pool, id), false)
}
