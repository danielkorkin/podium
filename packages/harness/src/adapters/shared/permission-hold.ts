/**
 * THE MARK ON A PERMISSION HOOK THAT MAY WAIT (POD-248).
 *
 * A harness whose permission hook can answer the call posts it with this query parameter and a
 * hook timeout of {@link PERMISSION_HOOK_TIMEOUT_SECONDS}. An agent started before this carries
 * neither: its harness gives the hook up after ten minutes, which the daemon could not tell from
 * a person who answered. So only a marked post is ever held.
 */
export const PERMISSION_HOLD_PARAM = 'hold'
export const PERMISSION_HOLD_VALUE = 'permission'

/** How long the daemon keeps one permission hook waiting. Then the program's own dialog stands. */
export const PERMISSION_HOLD_MAX_MS = 7 * 24 * 60 * 60_000

/** The hook's own timeout: an hour longer, so that the daemon always ends the wait first. */
export const PERMISSION_HOOK_TIMEOUT_SECONDS = PERMISSION_HOLD_MAX_MS / 1000 + 3600

/** The hook URL, marked. */
export const permissionHoldUrl = (endpointUrl: string): string =>
  `${endpointUrl}${endpointUrl.includes('?') ? '&' : '?'}${PERMISSION_HOLD_PARAM}=${PERMISSION_HOLD_VALUE}`
