/**
 * WHICH BROWSER PAGES MAY ACT ON THIS SERVER: ONE RULE FOR EVERY TRANSPORT (POD-23).
 *
 * A browser names the page behind a request in `Origin`: scheme, host and port. CORS, the
 * credentialed routes, tRPC and both socket planes ask the policy built here, so they cannot
 * disagree. Every comparison is on the full origin. A page on another port of the same host is a
 * different program, also when that host is this computer.
 *
 * Trusted, and nothing else:
 *
 * - THIS SERVER'S OWN ORIGIN: the scheme and Host the request arrived with. Behind a reverse
 *   proxy the browser's scheme, and sometimes its host and port, are not what this process sees.
 *   They are read from the hop the operator trusts (`X-Forwarded-Proto`, `X-Forwarded-Host` at
 *   `trustedProxyHops`), and from the public URL this server advertises.
 * - THE DESKTOP SHELL'S bundled page, on a self-hosted server.
 * - AN ORIGIN THIS DEPLOYMENT NAMED in `allowedOrigins` (split hosting, a separate dev server).
 *
 * No local port is trusted by number. Podium's own Vite server passes on the Host the browser
 * sent (`apps/web/vite.config.ts`), so its pages are this server's own origin.
 *
 * A page cannot widen this by sending forwarding headers itself: a cross-origin request with one
 * needs a preflight, which carries no such header and is refused, and a browser WebSocket cannot
 * set headers at all.
 */
import { isSecureRequest } from './request-scheme'
import type { ServerMode } from './server-mode'

/** What the policy says of a request, and why when it refuses. */
export type OriginVerdict = 'allowed' | 'no-origin' | 'parse' | 'not-allowed'

export type OriginPolicy = (request: Request) => OriginVerdict

/** The page the desktop shell bundles. A URL with this scheme has no `URL.origin`. */
const DESKTOP_SHELL_ORIGIN = 'tauri://localhost'

export interface OriginRules {
  /** Hosted servers do not trust the desktop shell's bundled page. Default `self-hosted`. */
  readonly mode?: ServerMode | undefined
  /** The exact origins in `allowedOrigins`, normalized by the config parser. */
  readonly allowed?: ReadonlySet<string> | undefined
  /** How many proxy hops' forwarding headers are believed. Default 0: none. */
  readonly trustedProxyHops?: number | undefined
  /** The advertised address, read when it decides, so a new tunnel address takes effect. */
  readonly publicUrl?: (() => string | undefined) | undefined
}

export function isDesktopShellOrigin(origin: string): boolean {
  return origin === DESKTOP_SHELL_ORIGIN
}

/** The normalized `scheme://host[:port]` of a web origin; undefined for anything else. */
export function webOrigin(value: string | undefined): string | undefined {
  const url = value === undefined ? null : URL.parse(value)
  return url && (url.protocol === 'https:' || url.protocol === 'http:') ? url.origin : undefined
}

/** The value the trusted hop wrote: `hops` entries from the end, as `isSecureRequest` reads it. */
function trustedEntry(value: string | null, hops: number): string | undefined {
  if (value === null || hops <= 0 || !Number.isSafeInteger(hops)) return undefined
  const chain = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  return chain[chain.length - hops]
}

/** Whether `origin` is this server's own, as the browser behind `request` addressed it. */
function isOwnOrigin(origin: string, request: Request, rules: OriginRules): boolean {
  const hops = rules.trustedProxyHops ?? 0
  const forwardedProto = request.headers.get('x-forwarded-proto') ?? undefined
  const scheme = isSecureRequest(request.url, forwardedProto, hops) ? 'https' : 'http'
  if (origin === webOrigin(`${scheme}://${new URL(request.url).host}`)) return true
  const forwardedHost = trustedEntry(request.headers.get('x-forwarded-host'), hops)
  if (forwardedHost !== undefined && origin === webOrigin(`${scheme}://${forwardedHost}`)) {
    return true
  }
  return origin === webOrigin(rules.publicUrl?.())
}

export function createOriginPolicy(rules: OriginRules = {}): OriginPolicy {
  return (request) => {
    const sent = request.headers.get('origin')
    if (!sent) return 'no-origin'
    if (isDesktopShellOrigin(sent)) return rules.mode === 'hosted' ? 'not-allowed' : 'allowed'
    const parsed = URL.parse(sent)
    if (!parsed) return 'parse'
    const origin = webOrigin(sent)
    if (origin === undefined) return 'not-allowed'
    return rules.allowed?.has(origin) || isOwnOrigin(origin, request, rules)
      ? 'allowed'
      : 'not-allowed'
  }
}

/** A page this server does not trust sent the request. No Origin is a native or same-origin caller. */
export function isForeignOrigin(policy: OriginPolicy, request: Request): boolean {
  const verdict = policy(request)
  return verdict === 'parse' || verdict === 'not-allowed'
}

/** The policy of a route set up without one: this server's own origin and the desktop shell. */
export const OWN_ORIGIN_ONLY: OriginPolicy = createOriginPolicy()
