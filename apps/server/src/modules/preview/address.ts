/**
 * THE ADDRESS OF A LIVE PREVIEW (POD-16): a hostname of its own, never one of Podium's.
 *
 * - `http://<label>.localhost:<port>`: for a browser on the server's own computer, no setup.
 * - `https://<label>.<preview domain>`: for every other device. A proxy with a wildcard
 *   certificate passes the domain to the preview port.
 * - `https://<Podium's host>:<second port>`: every preview at one address (`second-port.ts`).
 *
 * THE LABEL IS THE GRANT: 128 random bits. Whoever has the name sees the app while the preview is
 * open, so no other check of a request rests on anything a page could send or plant, a cookie
 * least of all. Never log it.
 */
import { randomBytes } from 'node:crypto'
import { mayBeSameSite } from '@podium/runtime/config'

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'
/** 128 bits in base32, then the name of the process that holds it, on hosted Podium. */
const LABEL = /^([a-z2-7]{26})(?:-([a-z0-9]{1,24}))?$/

export interface PreviewLabel {
  /** 128 random bits: 26 characters of lowercase base32. */
  readonly random: string
  /** Which process holds the preview. Absent on self-hosted Podium, which has one. */
  readonly slot?: string
}

/** The one place a preview's hostname label is made and read. */
export const previewLabel = {
  mint(slot?: string): string {
    let bits = 0n
    for (const byte of randomBytes(16)) bits = (bits << 8n) | BigInt(byte)
    let random = ''
    for (let left = 26; left > 0; left--) {
      random = ALPHABET[Number(bits & 31n)] + random
      bits >>= 5n
    }
    return slot === undefined ? random : `${random}-${slot}`
  },
  parse(label: string): PreviewLabel | undefined {
    const found = LABEL.exec(label)
    if (!found) return undefined
    return { random: found[1]!, ...(found[2] === undefined ? {} : { slot: found[2] }) }
  },
}

/** Where previews are served: one of the shapes above. */
export type PreviewBase =
  | { readonly kind: 'localhost'; readonly port: number }
  | { readonly kind: 'domain'; readonly domain: string }
  | { readonly kind: 'second-port'; readonly origin: string }

export const previewOrigin = (base: PreviewBase, label: string): string =>
  base.kind === 'localhost'
    ? `http://${label}.localhost:${base.port}`
    : base.kind === 'domain'
      ? `https://${label}.${base.domain}`
      : base.origin

/** Which preview a request's `Host` names, and at which kind of address. */
export function previewOfHost(
  host: string | null,
  domain: string | undefined,
): { readonly label: string; readonly kind: PreviewBase['kind'] } | undefined {
  const name = host?.toLowerCase().replace(/:\d+$/, '') ?? ''
  for (const [kind, parent] of [
    ['localhost', 'localhost'],
    ['domain', domain],
  ] as const) {
    if (parent === undefined || !name.endsWith(`.${parent}`)) continue
    const label = name.slice(0, -parent.length - 1)
    if (previewLabel.parse(label)) return { label, kind }
  }
  return undefined
}

/**
 * WHY A PREVIEW DOMAIN MAY NOT BE USED: a page under Podium's own site can set Podium's cookies,
 * and so sign a person out or into another account (tested in Chromium and WebKit, POD-16).
 * Undefined when none of `addresses` (where Podium itself is opened) may be the same site.
 */
export function previewDomainRefusal(
  domain: string,
  addresses: readonly (string | undefined)[],
): string | undefined {
  for (const address of addresses) {
    const host = address === undefined ? undefined : URL.parse(address)?.hostname
    if (host && mayBeSameSite(host, domain))
      return `The preview domain ${domain} may share cookies with Podium at ${host}. Use a domain under another registered name.`
  }
  return undefined
}
