/**
 * Harness-only: the filter sheet's Project choices, without a pool or a server.
 * Stands in for `src/client/use-launch-inputs`.
 */
const PATHS: readonly string[] = ['/work/podium']

export const useLaunchRepositoryPaths = (): readonly string[] => PATHS
