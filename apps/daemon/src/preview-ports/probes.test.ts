import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createPreviewPortFinder, inCheckout, systemPortProbe } from './finder'
import { linuxPortProbe } from './linux'
import { macosPortProbe } from './macos'
import { localServerPort } from './podium-processes'
import type { PortProbe } from './snapshot'
import { dropReusedParents, parseProcessEntry, parseTcpTable } from './windows'

const folders: string[] = []
const scratch = async (): Promise<string> => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'podium-ports-')))
  folders.push(folder)
  return folder
}
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

it('reads Linux listeners, their owners and their environment', async () => {
  const proc = await scratch()
  await mkdir(join(proc, 'net'))
  const row = (address: string, state: string, inode: number) =>
    `   0: ${address} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000  1000        0 ${inode} 1`
  await writeFile(
    join(proc, 'net/tcp'),
    ['  sl header', row('0100007F:1435', '0A', 71), row('0100007F:0050', '01', 72)].join('\n'),
  )
  await writeFile(
    join(proc, 'net/tcp6'),
    [
      '  sl header',
      row('00000000000000000000000001000000:0BB8', '0A', 73),
      row('00000000000000000000000000000000:0BB9', '0A', 74),
      row('0000000000000000FFFF00000100007F:0BBA', '0A', 75),
    ].join('\n'),
  )
  await mkdir(join(proc, '42/fd'), { recursive: true })
  await symlink('socket:[71]', join(proc, '42/fd/3'))
  await symlink('/dev/null', join(proc, '42/fd/4'))
  await symlink('/work/app', join(proc, '42/cwd'))
  await writeFile(join(proc, '42/stat'), '42 (next (v16) x) S 7 42 42 0')
  await writeFile(join(proc, '42/cmdline'), 'node\0server.js\0')
  await writeFile(
    join(proc, '42/environ'),
    'A=b=c\0PODIUM_SESSION_ID=s-1\0NODE_OPTIONS=--inspect=7000\0',
  )
  await writeFile(join(proc, '42/cgroup'), '0::/user.slice/podium-a.scope\n')
  const probe = linuxPortProbe(proc)
  expect(await probe.listeners()).toEqual([
    { port: 5173, address: '127.0.0.1', pid: 42 },
    { port: 3000, address: '::1' },
    { port: 3001, address: '::' },
    { port: 3002, address: '127.0.0.1' },
  ])
  expect(await probe.processes()).toEqual([{ pid: 42, ppid: 7, name: 'next (v16) x' }])
  expect(await probe.describe([42, 43])).toEqual(
    new Map([
      [
        42,
        {
          command: 'node server.js',
          cwd: '/work/app',
          sessionId: 's-1',
          debugOptions: 'NODE_OPTIONS=--inspect=7000',
          cgroup: '/user.slice/podium-a.scope',
        },
      ],
    ]),
  )
})

it('reads macOS listeners and tells a command from the environment after it', async () => {
  const probe = macosPortProbe(async (file, args) => {
    if (args.includes('-iTCP'))
      return 'p42\nf12\ntIPv4\nn127.0.0.1:5173\nf13\ntIPv6\nn[::1]:5173\nf14\ntIPv6\nn*:3000\np43\nf3\ntIPv4\nn*:80\n'
    if (file.endsWith('lsof')) return 'p42\nfcwd\nn/work/naïve app\n'
    if (args.includes('pid=,ppid=,comm=')) return '   42     7 /Applications/My App/node\n'
    const command = '   42 node say PODIUM_SESSION_ID=from-an-argument'
    return args.includes('-E')
      ? `${command} HOME=/Users/a PODIUM_SESSION_ID=s-1 NODE_OPTIONS=--inspect=7000 --no-warnings Z=1\n`
      : `${command}\n`
  })
  expect(await probe.listeners()).toEqual([
    { pid: 42, port: 5173, address: '127.0.0.1' },
    { pid: 42, port: 5173, address: '::1' },
    { pid: 42, port: 3000, address: '::' },
    { pid: 43, port: 80, address: '0.0.0.0' },
  ])
  expect(await probe.processes()).toEqual([{ pid: 42, ppid: 7, name: 'node' }])
  expect((await probe.describe([42])).get(42)).toEqual({
    command: 'node say PODIUM_SESSION_ID=from-an-argument',
    cwd: '/work/naïve app',
    sessionId: 's-1',
    debugOptions: 'NODE_OPTIONS=--inspect=7000 --no-warnings',
  })
})

it('reads the Windows tables', () => {
  const v4 = Buffer.alloc(4 + 24)
  v4.writeUInt32LE(1, 0)
  v4.set([127, 0, 0, 1], 8)
  v4.writeUInt16BE(5173, 12)
  v4.writeUInt32LE(4242, 24)
  expect(parseTcpTable(v4, 'IPv4')).toEqual([{ address: '127.0.0.1', port: 5173, pid: 4242 }])
  const v6 = Buffer.alloc(4 + 56 * 2)
  v6.writeUInt32LE(2, 0)
  v6[4 + 15] = 1
  v6.writeUInt16BE(3000, 4 + 20)
  v6.writeUInt32LE(7, 4 + 52)
  v6.writeUInt16BE(3001, 60 + 20)
  v6.writeUInt32LE(8, 60 + 52)
  expect(parseTcpTable(v6, 'IPv6')).toEqual([
    { address: '::1', port: 3000, pid: 7 },
    { address: '::', port: 3001, pid: 8 },
  ])
  const entry = Buffer.alloc(568)
  entry.writeUInt32LE(42, 8)
  entry.writeUInt32LE(7, 32)
  entry.write('node.exe', 44, 'utf16le')
  expect(parseProcessEntry(entry)).toEqual({ pid: 42, ppid: 7, name: 'node.exe' })
})

it('cuts a Windows process loose from a parent whose number was given away', () => {
  const started = new Map([
    [7, 100n],
    [42, 200n],
    [8, 300n],
    [43, 200n],
  ])
  const rows = [
    { pid: 42, ppid: 7, name: 'node.exe' },
    { pid: 43, ppid: 8, name: 'node.exe' },
    { pid: 44, ppid: 7, name: 'system' },
  ]
  expect(dropReusedParents(rows, (pid) => started.get(pid)).map(({ ppid }) => ppid)).toEqual([
    7, 0, 0,
  ])
})

it('keeps a worktree inside the main checkout apart, but not a nested clone', async () => {
  const main = await scratch()
  const tree = join(main, '.worktrees/task')
  await mkdir(join(tree, 'apps/web'), { recursive: true })
  await writeFile(join(tree, '.git'), `gitdir: ${main}/.git/worktrees/task\n`)
  await mkdir(join(main, 'vendor/lib'), { recursive: true })
  await writeFile(join(main, 'vendor/lib/.git'), 'gitdir: ../../.git/modules/lib\n')
  expect(await inCheckout(main, join(tree, 'apps/web'))).toBe(false)
  expect(await inCheckout(tree, join(tree, 'apps/web'))).toBe(true)
  expect(await inCheckout(tree, tree)).toBe(true)
  expect(await inCheckout(main, join(main, 'vendor/lib'))).toBe(true)
  expect(await inCheckout(tree, main)).toBe(false)
  expect(await inCheckout(main, `${main}-other`)).toBe(false)
})

it('checks a typed port: found, not verified, or refused', async () => {
  const checkout = await scratch()
  let listeners = [
    { port: 5173, address: '127.0.0.1', pid: 42 },
    { port: 9229, address: '127.0.0.1', pid: 42 },
  ]
  const probe: PortProbe = {
    listeners: async () => listeners,
    processes: async () => [{ pid: 42, ppid: 1, name: 'node' }],
    describe: async () => new Map([[42, { command: 'node a.js', cwd: checkout }]]),
  }
  const finder = createPreviewPortFinder({
    podium: () => ({ pids: [], ports: new Set([18_787]), agentPrograms: new Set(), sessions: [] }),
    sessionFolders: () => new Map(),
    runScripts: () => [],
    probe,
  })
  expect(await finder.check(checkout, 5173)).toEqual({
    state: 'found',
    port: { port: 5173, source: 'directory', addresses: ['127.0.0.1'], process: 'node' },
  })
  // A container's port: this user cannot see who listens.
  expect(await finder.check(checkout, 8080)).toEqual({ state: 'not-verified' })
  expect(await finder.check(checkout, 9229)).toEqual({ state: 'refused', reason: 'debugger' })
  expect(await finder.check(checkout, 18_787)).toEqual({ state: 'refused', reason: 'podium' })
  // The same answer without a checkout, for every new connection of the preview relay.
  expect(await finder.refused(9229)).toBe('debugger')
  expect(await finder.refused(5173)).toBeUndefined()
  // The app stopped: the next connection is no longer its own.
  listeners = []
  expect(await finder.check(checkout, 5173)).toEqual({ state: 'not-verified' })
})

it('reads no ports on Windows until its reader has run there', async () => {
  expect(systemPortProbe('win32')).toBeUndefined()
  expect(systemPortProbe('linux')).toBeDefined()
  expect(systemPortProbe('darwin')).toBeDefined()
})

it('says it cannot tell, rather than that a port is free to open', async () => {
  const deps = {
    podium: () => ({
      pids: [],
      ports: new Set<number>(),
      agentPrograms: new Set(''),
      sessions: [],
    }),
    sessionFolders: () => new Map(),
    runScripts: () => [],
  }
  await expect(
    createPreviewPortFinder({ ...deps, probe: undefined }).refused(3000),
  ).rejects.toThrow()
  const probe: PortProbe = {
    listeners: () => Promise.reject(new Error('lsof failed')),
    processes: async () => [],
    describe: async () => new Map(),
  }
  await expect(createPreviewPortFinder({ ...deps, probe }).refused(3000)).rejects.toThrow('lsof')
})

it("knows the server's port only when the server runs on this computer", () => {
  expect(localServerPort('ws://127.0.0.1:18787')).toBe(18_787)
  expect(localServerPort('https://localhost')).toBe(443)
  expect(localServerPort('wss://podium.example.com:8443')).toBeUndefined()
})
