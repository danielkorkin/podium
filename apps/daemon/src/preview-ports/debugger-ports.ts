import type { ProcessDetail } from './snapshot'

/**
 * Ports that are a debugger's by default, blocked whoever listens there. Node opens 9229 on a
 * bare SIGUSR1, with nothing on its command line; 9222 is Chrome's. Node's worker processes
 * count up from 9229.
 */
const isDefaultDebuggerPort = (port: number): boolean =>
  port === 9222 || (port >= 9229 && port <= 9239)

/** Programs whose every port controls another program. */
const DEBUGGER_PROGRAMS = new Set([
  'chromedriver',
  'dlv',
  'geckodriver',
  'msedgedriver',
  'safaridriver',
])

/** Each option, and the port it opens when it names none. */
const OPTIONS: readonly { readonly pattern: RegExp; readonly fallback?: number }[] = [
  // Node: --inspect, --inspect=9230, --inspect-brk=0.0.0.0:9230. Bun: --inspect=ws://host:6499/id.
  { pattern: /(?<=^|[\s=])--(?:inspect(?:-brk|-wait|-port)?|debug-port)(?:=(\S*))?(?=\s|$)/g },
  // Chrome, Edge and Electron, usually started by a browser test.
  { pattern: /(?<=^|\s)--remote-debugging-port(?:[= ](\S*))?(?=\s|$)/g, fallback: 0 },
  { pattern: /\bBUN_INSPECT(?:_CONNECT_TO)?=(\S+)/g, fallback: 6499 },
  { pattern: /\bdebugpy\b.*?--listen[= ](\S+)/g, fallback: 5678 },
  { pattern: /[:=]jdwp[=:]\S*?\baddress=([^\s,]+)/g, fallback: 0 },
  { pattern: /[:=]jdwp[=:](?!\S*\baddress=)\S*/g, fallback: 0 },
]

/** `9230`, `0.0.0.0:9230`, `*:9230`, `[::1]:9230`, `ws://localhost:9230/id`. */
const portIn = (value: string): number | undefined => {
  const match = /^(?:(?:\w+:\/\/)?(?:\[[^\]]*\]|[^\s:/]*):)?(\d+)(?:\/\S*)?$/.exec(value)
  return match ? Number(match[1]) : undefined
}

/**
 * Whether a process's listener is a debugger. A process asked for a debugger on a port the
 * system picks (`=0`) has every port withheld: nothing tells its app's port apart, and a
 * debugger lets whoever reaches it run code.
 */
export function isDebuggerPort(
  port: number,
  name: string,
  detail: ProcessDetail | undefined,
): boolean {
  if (isDefaultDebuggerPort(port)) return true
  if (DEBUGGER_PROGRAMS.has(name.replace(/\.exe$/i, '').toLowerCase())) return true
  const text = `${detail?.command ?? ''} ${detail?.debugOptions ?? ''}`
  return OPTIONS.some(({ pattern, fallback }) =>
    [...text.matchAll(pattern)].some((match) => {
      const named = portIn(match[1] ?? '') ?? fallback
      // A bare --inspect: 9229 in Node, blocked above, and 6499 in Bun.
      return named === undefined ? port === 6499 : named === 0 || named === port
    }),
  )
}
