import { throughRestarts } from '@/lib/chunk-recovery'
import { lazy } from '@/lib/lazy-surface'

/** The checkpoints dialog, loaded when it is first opened. */
export const LazyCheckpointsDialog = lazy(() =>
  throughRestarts(() => import('./CheckpointsDialog')).then((module) => ({
    default: module.CheckpointsDialog,
  })),
)
