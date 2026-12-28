/**
 * AN APP'S ANSWER, AS A BROWSER MAY SEE IT AT THE PREVIEW'S ADDRESS (POD-16). The app believes it
 * is at `localhost:<port>`; the relay carries its headers untouched, and this is what changes:
 *
 * - `Location` and `Refresh` to the app itself point at the preview.
 * - `Set-Cookie` loses `Domain`: a cookie stays with the preview that set it. One that names a
 *   cookie of Podium's anywhere goes: WebKit reads two cookies out of `a=1, b=2`.
 * - `X-Frame-Options` goes and `frame-ancestors` names Podium, the one page that may show it.
 * - `Referrer-Policy` is `same-origin`: the preview's address is its key, and a browser would
 *   otherwise name it to every other site the app loads something from. An app's own
 *   `no-referrer` stays.
 * - What outlives a preview or reaches past it goes: HSTS, `Alt-Svc`, `Clear-Site-Data`.
 *
 * What a page does by itself is not a header: under a preview domain a script can still set a
 * cookie for the whole domain, which other previews get (docs/live-previews.md).
 */
import { type PreviewHeaders, previewEndToEndHeaders } from '@podium/protocol'

const DROPPED = new Set([
  'x-frame-options',
  'strict-transport-security',
  'public-key-pins',
  'alt-svc',
  'clear-site-data',
  'referrer-policy',
])

const PODIUM_COOKIE_IN = /(?:^|[\s,;="])(?:__(?:[a-z]+-)+)?podium(?:[._=-]|\s*=)/i

export interface PreviewPage {
  /** The preview's own address, no path. */
  readonly origin: string
  /** The app's port on its machine. */
  readonly port: number
  /** The pages that may show the preview: Podium's. */
  readonly frameAncestors: Iterable<string>
}

/** An address of the app itself, moved to the preview; any other as it is. */
function moved(target: string, page: PreviewPage): string {
  const url = /^(?:https?:)?\/\//i.test(target)
    ? URL.parse(target, `http://localhost:${page.port}`)
    : null
  if (!url || (url.port || (url.protocol === 'https:' ? '443' : '80')) !== String(page.port))
    return target
  if (!['localhost', '127.0.0.1', '[::1]', '0.0.0.0'].includes(url.hostname)) return target
  return page.origin + url.pathname + url.search + url.hash
}

/** Every policy of the header without its `frame-ancestors`; undefined when nothing is left. */
function withoutFrameAncestors(value: string): string | undefined {
  const policies = value
    .split(',')
    .map((policy) =>
      policy
        .split(';')
        .filter((directive) => !/^\s*frame-ancestors(?:\s|$)/i.test(directive))
        .join(';')
        .trim(),
    )
    .filter((policy) => policy.replaceAll(';', '').trim() !== '')
  return policies.length === 0 ? undefined : policies.join(', ')
}

export function previewResponseHeaders(headers: PreviewHeaders, page: PreviewPage): PreviewHeaders {
  const kept = previewEndToEndHeaders(headers).flatMap(([name, value]): PreviewHeaders => {
    const lower = name.toLowerCase()
    if (DROPPED.has(lower)) return []
    if (lower === 'location') return [[name, moved(value, page)]]
    if (lower === 'refresh')
      return [
        [
          name,
          value.replace(
            /^(\s*[\d.]+\s*[;,]\s*(?:url\s*=\s*)?)(["']?)([^"']*)\2/i,
            (_all, before: string, quote: string, target: string) =>
              before + quote + moved(target, page) + quote,
          ),
        ],
      ]
    if (lower === 'set-cookie' && PODIUM_COOKIE_IN.test(value)) return []
    if (lower === 'set-cookie')
      return [[name, value.replace(/;\s*domain\s*(?:=[^;]*)?(?=;|$)/gi, '')]]
    if (lower === 'content-security-policy') {
      const policy = withoutFrameAncestors(value)
      return policy === undefined ? [] : [[name, policy]]
    }
    return [[name, value]]
  })
  // The last policy counts. An app may name nobody at all, which is stricter; nothing else is.
  const asked = headers
    .filter(([name]) => name.toLowerCase() === 'referrer-policy')
    .flatMap(([, value]) => value.split(','))
    .at(-1)
  // `'self'`: an app may show its own pages in frames (Storybook does).
  return [
    ...kept,
    ['content-security-policy', ["frame-ancestors 'self'", ...page.frameAncestors].join(' ')],
    [
      'referrer-policy',
      asked?.trim().toLowerCase() === 'no-referrer' ? 'no-referrer' : 'same-origin',
    ],
  ]
}
