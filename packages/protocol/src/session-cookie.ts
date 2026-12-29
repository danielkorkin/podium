// LEGACY(remove-after: 2027-06): old cookie name read only by carry-over; removing it requires older browsers to sign in again.
export const SESSION_COOKIE = 'podium_session'

/** Shared identity's signed, HttpOnly device sign-in cookies. */
export const LOCAL_DEVICE_SIGN_IN_COOKIE = 'podium.session_token'
export const SECURE_DEVICE_SIGN_IN_COOKIE = '__Secure-podium.session_token'
/**
 * The only HTTPS name of a server whose previews ever had a second port (POD-24). A page there
 * shares the host name, and with it the cookie jar: no script can set a cookie of this name.
 */
export const HTTP_ONLY_DEVICE_SIGN_IN_COOKIE = '__Host-Http-podium.session_token'

export const deviceSignInCookieName = (scheme: string): string =>
  scheme === 'https:' ? SECURE_DEVICE_SIGN_IN_COOKIE : LOCAL_DEVICE_SIGN_IN_COOKIE

/**
 * A browser that sends no `Sec-Fetch-Site` cannot be told from another page of the host, so it
 * cannot sign in to a server whose previews have or had a second port (POD-24).
 */
export const BROWSER_TOO_OLD = {
  error: 'browser_too_old',
  message:
    'This browser is too old for this Podium server. Update it: Podium needs at least Safari 16.4, Chrome 76 or Firefox 90 here. If yours is newer, a proxy in between removes the Sec-Fetch-Site header.',
} as const
