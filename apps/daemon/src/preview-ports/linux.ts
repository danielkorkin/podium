import { readdir, readFile, readlink } from 'node:fs/promises'
import { join } from 'node:path'
import { parseProcCgroup } from '@podium/process/screen'
import type { Listener, PortProbe, ProcessDetail, ProcessRow } from './snapshot'

/** `0A` in the state column of /proc/net/tcp. */
const TCP_LISTEN = '0A'
const PARALLEL = 32

/** An address as /proc/net prints it: 32-bit words, each in the host's (little-endian) order. */
function parseAddress(hex: string): string | undefined {
  if (!/^(?:[0-9A-F]{8}|[0-9A-F]{32})$/i.test(hex)) return undefined
  const bytes = (hex.match(/.{8}/g) ?? []).flatMap((word) =>
    [6, 4, 2, 0].map((at) => Number.parseInt(word.slice(at, at + 2), 16)),
  )
  if (bytes.length === 4) return bytes.join('.')
  if (bytes.every((byte) => byte === 0)) return '::'
  if (bytes.slice(0, 15).every((byte) => byte === 0) && bytes[15] === 1) return '::1'
  // An IPv4 address in an IPv6 socket.
  if (bytes.slice(0, 10).every((byte) => byte === 0) && bytes[10] === 255 && bytes[11] === 255)
    return bytes.slice(12).join('.')
  // Any other address is not loopback; its exact spelling is never compared.
  return hex.toLowerCase()
}

export function parseProcNetTcp(text: string): { port: number; address: string; inode: string }[] {
  return text.split('\n').flatMap((line) => {
    const columns = line.trim().split(/\s+/)
    if (columns[3] !== TCP_LISTEN) return []
    const [hex = '', portHex = ''] = (columns[1] ?? '').split(':')
    const address = parseAddress(hex)
    const port = Number.parseInt(portHex, 16)
    const inode = columns[9]
    return address && port > 0 && inode ? [{ port, address, inode }] : []
  })
}

async function eachOf<T>(items: readonly T[], run: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, items.length) }, async () => {
      while (next < items.length) await run(items[next++] as T)
    }),
  )
}

const unlessGone = async (read: Promise<string>): Promise<string | undefined> => {
  try {
    return await read
  } catch {
    return undefined
  }
}

export function linuxPortProbe(procRoot = '/proc'): PortProbe {
  const pids = async (): Promise<number[]> =>
    (await readdir(procRoot)).filter((entry) => /^\d+$/.test(entry)).map(Number)
  return {
    async listeners() {
      const v4 = await readFile(join(procRoot, 'net/tcp'), 'utf8')
      // Absent on a host without IPv6.
      const v6 = await unlessGone(readFile(join(procRoot, 'net/tcp6'), 'utf8'))
      const sockets = [...parseProcNetTcp(v4), ...parseProcNetTcp(v6 ?? '')]
      if (sockets.length === 0) return []
      const owners = new Map<string, Set<number>>(sockets.map(({ inode }) => [inode, new Set()]))
      await eachOf(await pids(), async (pid) => {
        const folder = join(procRoot, String(pid), 'fd')
        let files: string[]
        try {
          files = await readdir(folder)
        } catch {
          return // Another user's process, or it ended.
        }
        for (const file of files) {
          const target = await unlessGone(readlink(join(folder, file)))
          const inode = target && /^socket:\[(\d+)\]$/.exec(target)?.[1]
          if (inode) owners.get(inode)?.add(pid)
        }
      })
      return sockets.flatMap(({ port, address, inode }): Listener[] => {
        const held = [...(owners.get(inode) ?? [])]
        return held.length > 0 ? held.map((pid) => ({ port, address, pid })) : [{ port, address }]
      })
    },
    async processes() {
      const rows: ProcessRow[] = []
      await eachOf(await pids(), async (pid) => {
        const stat = await unlessGone(readFile(join(procRoot, String(pid), 'stat'), 'utf8'))
        if (!stat) return
        // `pid (comm) state ppid ...`: comm may hold spaces and parentheses.
        const close = stat.lastIndexOf(')')
        rows.push({
          pid,
          ppid: Number(stat.slice(close + 2).split(' ')[1]),
          name: stat.slice(stat.indexOf('(') + 1, close),
        })
      })
      return rows
    },
    async describe(wanted) {
      const details = new Map<number, ProcessDetail>()
      await eachOf(wanted, async (pid) => {
        const folder = join(procRoot, String(pid))
        const [command, cwd, environ, cgroup] = await Promise.all([
          unlessGone(readFile(join(folder, 'cmdline'), 'utf8')),
          unlessGone(readlink(join(folder, 'cwd'))),
          unlessGone(readFile(join(folder, 'environ'), 'utf8')),
          unlessGone(readFile(join(folder, 'cgroup'), 'utf8')),
        ])
        if (command === undefined) return
        const env = new Map(
          (environ ?? '').split('\0').map((entry) => {
            const at = entry.indexOf('=')
            return [entry.slice(0, at), entry.slice(at + 1)] as const
          }),
        )
        const sessionId = env.get('PODIUM_SESSION_ID')
        const debugOptions = ['NODE_OPTIONS', 'BUN_INSPECT']
          .flatMap((name) => (env.get(name) ? [`${name}=${env.get(name)}`] : []))
          .join(' ')
        const group = cgroup === undefined ? undefined : parseProcCgroup(cgroup)
        details.set(pid, {
          command: command.replaceAll('\0', ' ').trim(),
          ...(cwd ? { cwd } : {}),
          ...(sessionId ? { sessionId } : {}),
          ...(debugOptions ? { debugOptions } : {}),
          ...(group ? { cgroup: group } : {}),
        })
      })
      return details
    },
  }
}
