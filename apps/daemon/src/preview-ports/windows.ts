/// <reference path="./bun-ffi.d.ts" />
/**
 * Windows: `GetExtendedTcpTable` for the listeners and a Toolhelp snapshot for the process tree,
 * called in this process through `bun:ffi`. PowerShell answers the same questions, but starting
 * it every 3 s costs more than the whole sample.
 *
 * Two limits. A process's folder and environment are not read (Windows has no call for them), so
 * only a process tree proves whose port it is: a server whose starter has ended is not found.
 * And podium-host's job object has no name another process could open, so the tree is walked.
 */
import type { Listener, PortProbe, ProcessDetail, ProcessRow } from './snapshot'

const AF_INET = 2
const AF_INET6 = 23
const TCP_TABLE_OWNER_PID_LISTENER = 3
const ERROR_INSUFFICIENT_BUFFER = 122
const TH32CS_SNAPPROCESS = 2
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
const PROCESS_COMMAND_LINE_INFORMATION = 60
/** `sizeof(PROCESSENTRY32W)` on 64-bit Windows. */
const PROCESS_ENTRY_BYTES = 568

/** `MIB_TCPTABLE_OWNER_PID` (IPv4) or `MIB_TCP6TABLE_OWNER_PID`: a count, then the rows. */
export function parseTcpTable(table: Buffer, family: 'IPv4' | 'IPv6'): Listener[] {
  const row =
    family === 'IPv4'
      ? { bytes: 24, address: 4, port: 8, pid: 20 }
      : { bytes: 56, address: 0, port: 20, pid: 52 }
  return Array.from({ length: table.readUInt32LE(0) }, (_, index) => {
    const at = 4 + index * row.bytes
    const raw = table.subarray(at + row.address, at + row.address + (family === 'IPv4' ? 4 : 16))
    return {
      address: family === 'IPv4' ? raw.join('.') : ipv6(raw),
      // The low 16 bits, in network order.
      port: table.readUInt16BE(at + row.port),
      pid: table.readUInt32LE(at + row.pid),
    }
  })
}

function ipv6(raw: Buffer): string {
  const hex = raw.toString('hex')
  if (/^0{32}$/.test(hex)) return '::'
  if (/^0{31}1$/.test(hex)) return '::1'
  // Any other address is not loopback; its exact spelling is never compared.
  return /^0{20}f{4}/.test(hex) ? raw.subarray(12).join('.') : hex
}

/** One `PROCESSENTRY32W`. */
export function parseProcessEntry(entry: Buffer): ProcessRow {
  const file = entry.toString('utf16le', 44, 44 + 520)
  return {
    pid: entry.readUInt32LE(8),
    ppid: entry.readUInt32LE(32),
    name: file.slice(0, file.indexOf('\0')),
  }
}

/**
 * Windows keeps the number of a parent that ended, and gives it to a later process. A parent
 * younger than its child is such a stranger, so the child is cut loose from it.
 */
export function dropReusedParents(
  rows: readonly ProcessRow[],
  startedAt: (pid: number) => bigint | undefined,
): ProcessRow[] {
  return rows.map((row) => {
    const own = startedAt(row.pid)
    const parent = startedAt(row.ppid)
    // Unreadable is another user's or a system process: never one of a session's.
    const real = own !== undefined && parent !== undefined && parent <= own
    return real ? row : { ...row, ppid: 0 }
  })
}

async function openLibraries() {
  const { dlopen, FFIType, ptr } = await import('bun:ffi')
  const { u32, i32, u64 } = FFIType
  const pointer = FFIType.ptr
  const iphlpapi = dlopen('iphlpapi.dll', {
    GetExtendedTcpTable: { args: [pointer, pointer, i32, u32, i32, u32], returns: u32 },
  }).symbols
  const ntdll = dlopen('ntdll.dll', {
    NtQueryInformationProcess: { args: [u64, i32, pointer, u32, pointer], returns: i32 },
  }).symbols
  const kernel32 = dlopen('kernel32.dll', {
    CreateToolhelp32Snapshot: { args: [u32, u32], returns: u64 },
    Process32FirstW: { args: [u64, pointer], returns: i32 },
    Process32NextW: { args: [u64, pointer], returns: i32 },
    OpenProcess: { args: [u32, i32, u32], returns: u64 },
    GetProcessTimes: { args: [u64, pointer, pointer, pointer, pointer], returns: i32 },
    CloseHandle: { args: [u64], returns: i32 },
  }).symbols
  return { iphlpapi, ntdll, kernel32, ptr }
}
type Libraries = Awaited<ReturnType<typeof openLibraries>>

function tcpTable({ iphlpapi, ptr }: Libraries, family: number): Buffer {
  let size = 64 * 1024
  // The table can grow between the two calls.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const table = Buffer.alloc(size)
    const needed = Buffer.alloc(4)
    needed.writeUInt32LE(size)
    const code = iphlpapi.GetExtendedTcpTable(
      ptr(table),
      ptr(needed),
      0,
      family,
      TCP_TABLE_OWNER_PID_LISTENER,
      0,
    )
    if (code === 0) return table
    if (code !== ERROR_INSUFFICIENT_BUFFER) throw new Error(`GetExtendedTcpTable failed: ${code}`)
    size = needed.readUInt32LE(0) + 4_096
  }
  throw new Error('GetExtendedTcpTable: the table kept growing')
}

/** Runs `use` with a query handle; undefined when Windows gives none. */
function withProcess<T>(
  { kernel32 }: Libraries,
  pid: number,
  use: (handle: bigint) => T | undefined,
): T | undefined {
  const handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid)
  if (!handle) return undefined
  try {
    return use(handle)
  } finally {
    kernel32.CloseHandle(handle)
  }
}

function startTime(libraries: Libraries, pid: number): bigint | undefined {
  return withProcess(libraries, pid, (handle) => {
    const times = Buffer.alloc(32)
    const at = (offset: number) => libraries.ptr(times, offset)
    return libraries.kernel32.GetProcessTimes(handle, at(0), at(8), at(16), at(24))
      ? times.readBigUInt64LE(0)
      : undefined
  })
}

function commandLine(libraries: Libraries, pid: number): string | undefined {
  return withProcess(libraries, pid, (handle) => {
    // A UNICODE_STRING (length, capacity, pointer: 16 bytes), then its text; at most 64 KiB.
    const buffer = Buffer.alloc(16 + 65_536)
    const status = libraries.ntdll.NtQueryInformationProcess(
      handle,
      PROCESS_COMMAND_LINE_INFORMATION,
      libraries.ptr(buffer),
      buffer.length,
      null,
    )
    return status === 0 ? buffer.toString('utf16le', 16, 16 + buffer.readUInt16LE(0)) : undefined
  })
}

export function windowsPortProbe(): PortProbe {
  let opened: Promise<Libraries> | undefined
  const libraries = (): Promise<Libraries> => {
    opened ??= openLibraries()
    return opened
  }
  return {
    async listeners() {
      const libs = await libraries()
      return [
        ...parseTcpTable(tcpTable(libs, AF_INET), 'IPv4'),
        ...parseTcpTable(tcpTable(libs, AF_INET6), 'IPv6'),
      ]
    },
    async processes() {
      const libs = await libraries()
      const { kernel32, ptr } = libs
      const snapshot = kernel32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
      if (snapshot === 0xffff_ffff_ffff_ffffn) throw new Error('CreateToolhelp32Snapshot failed')
      const rows: ProcessRow[] = []
      try {
        const entry = Buffer.alloc(PROCESS_ENTRY_BYTES)
        entry.writeUInt32LE(PROCESS_ENTRY_BYTES, 0)
        let more = kernel32.Process32FirstW(snapshot, ptr(entry))
        while (more) {
          rows.push(parseProcessEntry(entry))
          more = kernel32.Process32NextW(snapshot, ptr(entry))
        }
      } finally {
        kernel32.CloseHandle(snapshot)
      }
      const started = new Map<number, bigint | undefined>()
      return dropReusedParents(rows, (pid) => {
        if (!started.has(pid)) started.set(pid, startTime(libs, pid))
        return started.get(pid)
      })
    },
    async describe(pids) {
      const libs = await libraries()
      return new Map(
        pids.flatMap((pid): [number, ProcessDetail][] => {
          const command = commandLine(libs, pid)
          return command === undefined ? [] : [[pid, { command }]]
        }),
      )
    },
  }
}
