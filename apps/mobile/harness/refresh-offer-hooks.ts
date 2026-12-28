/**
 * Harness-only: the one read `RefreshOffer` takes from `src/client/hooks`. The
 * real module needs the app's runtime and reaches Expo's native modules. The
 * offer still asks for the served build once on mount, which is the path shown.
 */
export const useServerBuild = (): string | undefined => undefined
