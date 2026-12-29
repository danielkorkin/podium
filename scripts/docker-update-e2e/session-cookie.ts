/**
 * The coordinator session as `e2e_login` captured it: `name=value`, exactly as
 * the server issued it. The name travels with the value because the gate drives
 * servers from both sides of the shared sign-in change, which renamed it.
 */
export function sessionCookie(pair: string, origin: string) {
  const equals = pair.indexOf('=')
  if (equals < 1) throw new Error('PODIUM_UPDATE_E2E_SESSION must be a name=value cookie')
  return { name: pair.slice(0, equals), value: pair.slice(equals + 1), url: origin }
}
