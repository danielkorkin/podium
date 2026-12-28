/**
 * CORS FOR THE HUMAN-CLIENT HTTP PLANE — `/trpc`, `/auth` and `/setup`.
 *
 * These three were `cors()` with hono's defaults, which answers every request
 * with `Access-Control-Allow-Origin: *` and never sets
 * `Access-Control-Allow-Credentials`. That combination is unusable by the web
 * client, because `reportingFetch` sends every tRPC call with
 * `credentials: 'include'` (the login session cookie), and the Fetch spec's CORS
 * check FAILS a credentialed response whose allow-origin is the wildcard. The
 * browser rejects it before any handler sees it, so the call surfaces as a bare
 * network error — `TypeError: Load failed` in WKWebView.
 *
 * That is not a theoretical combination: it is the desktop all-in-one shape.
 * The window loads the bundled UI from `tauri://localhost` and talks to the
 * loopback backend on a picked port (apps/desktop/src-tauri/src/main.rs), so
 * EVERY call it makes is cross-origin and credentialed. The result was an app
 * whose queries all failed silently (each caller has a `.catch`) and whose first
 * mutation — `setup.complete`, behind "Finish without telemetry" — was the first
 * failure a human could see. Onboarding could not be completed at all, and the
 * client's own log forwarding (`logs.forward`, same transport) was dark for the
 * same reason, which is why nothing was written down about any of it.
 *
 * So the origin is REFLECTED rather than wildcarded, and only for origins the origin policy
 * allows (`request-origin.ts`, the rule both socket planes use too). Reflecting is what makes credentials
 * legal; the allow-list is what keeps that from being an invitation.
 */
import type { MiddlewareHandler } from 'hono'
import { cors } from 'hono/cors'
import { type OriginPolicy, type OriginVerdict, OWN_ORIGIN_ONLY } from './request-origin'

export interface CorsOptions {
  /** Which pages may read a credentialed answer. Default: this server's own and the desktop shell. */
  readonly policy?: OriginPolicy | undefined
  /**
   * Told about every refusal that could be a misconfiguration. A missing Origin
   * is not one — that is a same-origin or non-browser caller — so it is not
   * reported.
   */
  readonly onRefused?:
    | ((info: {
        origin: string | undefined
        host: string | undefined
        reason: Exclude<OriginVerdict, 'allowed' | 'no-origin'>
      }) => void)
    | undefined
}

/** The CORS middleware every credentialed human-client route mounts. */
export function podiumCors(options: CorsOptions = {}): MiddlewareHandler {
  const policy = options.policy ?? OWN_ORIGIN_ONLY
  return cors({
    // Returning null leaves the response without an allow-origin header, which is the right
    // answer for a same-origin or non-browser caller as well as for a refused page.
    origin: (origin, c) => {
      const verdict = policy(c.req.raw)
      if (verdict === 'allowed') return origin
      if (verdict !== 'no-origin') {
        options.onRefused?.({
          origin: origin || undefined,
          host: c.req.header('host') || undefined,
          reason: verdict,
        })
      }
      return null
    },
    // The whole point: the login session cookie rides these calls.
    credentials: true,
    // POD-7552: a reload answer says the viewer's access moved (`SYNC_ACCESS_MOVED_HEADER`).
    exposeHeaders: ['Podium-Transfer-Id', 'Podium-Sync-Access-Moved'],
  })
}
