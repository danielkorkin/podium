import { type ReactNode, useState } from 'react'
import { ASCII_COVERAGE } from './podium-ascii'

/* ── ASCII wordmark ─────────────────────────────────────────────────────────
   The PODIUM wordmark ships as a precomputed 96×22 coverage grid (one hex
   nibble per cell — see scripts/generate-login-ascii.ts). Rendering maps
   coverage onto a density ramp. Light passes over it once when Podium starts,
   then it stands still: only an agent at work keeps moving.

   It lives here rather than in `LoginGate` because it is the identity of every
   screen Podium shows BEFORE (or instead of) the app: the login screen, the
   setup console, and the boot failures. Importing it from the login module
   dragged the whole password screen into a bundle that only needed a logo. */

const RAMP = ' .`\'^",:;!i~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$'

function asciiWordmark(): string {
  const n = RAMP.length - 1
  let out = ''
  for (const line of ASCII_COVERAGE) {
    for (let x = 0; x < line.length; x++) {
      const v = parseInt(line.charAt(x), 16)
      out += v === 0 ? ' ' : RAMP.charAt(Math.min(n, Math.max(1, Math.round((v / 15) * n))))
    }
    out += '\n'
  }
  return out
}
const ASCII_WORDMARK = asciiWordmark()

/* The boot gates each mount their own wordmark, so the pass is timed from the
   first one: a later mount joins it, or finds it over. */
let firstShownAt: number | undefined
function sinceFirstShown(): number {
  const now = performance.now()
  firstShownAt ??= now
  return now - firstShownAt
}

export function AsciiWordmark({ color }: { color: string }): ReactNode {
  const [elapsed] = useState(sinceFirstShown)
  return (
    <pre
      className="wordmark-pass"
      role="img"
      aria-label="Podium"
      style={{
        margin: 0,
        minHeight: 143,
        fontFamily: "Menlo, Consolas, 'Courier New', monospace",
        fontSize: '6.5px',
        lineHeight: 1,
        letterSpacing: 0,
        whiteSpace: 'pre',
        userSelect: 'none',
        color,
        animationDelay: `${-elapsed}ms`,
        transition: 'color var(--motion-state) var(--motion-ease-out)',
      }}
    >
      {ASCII_WORDMARK}
    </pre>
  )
}
