/**
 * THE PORTS OF A CHECKOUT'S RUNNING APPS (live previews, POD-26), found on this machine when
 * asked. Nothing runs between questions: the `checkout.ports` topic asks while someone watches,
 * and the preview relay asks again before each connection, because a port changes hands as soon
 * as its app stops.
 */
import { readFile, realpath } from 'node:fs/promises'
import { isMachinePathWithinRoot, machinePathDirname, machinePathsEqual } from '@podium/model'
import { PREVIEW_PORTS_MAX, type PreviewPort } from '@podium/protocol'
import {
  isSessionHost,
  type PodiumProcesses,
  PortAttribution,
  type ProcessHint,
  type RefusedPort,
} from './attribute'
import { linuxPortProbe } from './linux'
import { macosPortProbe } from './macos'
import type { PortProbe } from './snapshot'
import { windowsPortProbe } from './windows'

export interface PreviewPortDeps {
  /** Read at each question: sessions come and go. */
  readonly podium: () => PodiumProcesses
  /** The folder each session works in. */
  readonly sessionFolders: () => ReadonlyMap<string, string>
  /** What the project's run script started in this checkout. */
  readonly runScripts: (checkout: string) => readonly ProcessHint[]
  /** Undefined on a system whose ports Podium cannot read. */
  readonly probe?: PortProbe | undefined
}

/** The answer for one port a person picked or typed. */
export type PreviewPortCheck =
  | { readonly state: 'found'; readonly port: PreviewPort }
  /** Not proven to be this checkout's: another program's, a container's, or nobody's yet. */
  | { readonly state: 'not-verified' }
  | { readonly state: 'refused'; readonly reason: RefusedPort }

export interface PreviewPortFinder {
  readonly supported: boolean
  /** Most trusted first. Throws when the system refuses to list the ports. */
  find(checkout: string): Promise<PreviewPort[]>
  /**
   * Why nobody may preview this port, whoever asks and however it was chosen. Asked before every
   * new connection. Throws when the machine's ports cannot be read: treat that as refused.
   */
  refused(port: number): Promise<RefusedPort | undefined>
  /** `refused`, and then whether the checkout's own app holds the port. One reading for both. */
  check(checkout: string, port: number): Promise<PreviewPortCheck>
}

export function systemPortProbe(platform = process.platform): PortProbe | undefined {
  if (platform === 'linux') return linuxPortProbe()
  if (platform === 'darwin') return macosPortProbe()
  return platform === 'win32' ? windowsPortProbe() : undefined
}

/** A folder's real path; its own spelling once it is gone. */
const real = async (path: string): Promise<string> => await realpath(path).catch(() => path)

/** Whether a linked git worktree starts at `folder`: `.git` is then a file naming its git folder. */
async function isLinkedWorktree(folder: string): Promise<boolean> {
  const text = await readFile(`${folder}/.git`, 'utf8').catch(() => '')
  return /^gitdir:.*[\\/]worktrees[\\/][^\\/]+\s*$/.test(text)
}

/**
 * Whether `folder` is in the checkout at `root`. Podium keeps worktrees inside the main checkout
 * (`.worktrees/`), and each of those is a checkout of its own.
 */
export async function inCheckout(root: string, folder: string): Promise<boolean> {
  if (machinePathsEqual(root, folder)) return true
  if (!isMachinePathWithinRoot(root, folder)) return false
  for (let at = folder; !machinePathsEqual(at, root); at = machinePathDirname(at)) {
    if (await isLinkedWorktree(at)) return false
    if (machinePathDirname(at) === at) return false
  }
  return true
}

export function createPreviewPortFinder(deps: PreviewPortDeps): PreviewPortFinder {
  const probe = 'probe' in deps ? deps.probe : systemPortProbe()
  /** The readings under way: of every port, or of one. */
  const readings = new Map<number | 'every', Promise<Reading>>()

  interface Reading {
    readonly attribution: PortAttribution
    readonly folders: readonly string[]
  }
  const readMachine = async (only: number | 'every'): Promise<Reading> => {
    if (!probe) throw new Error(`listening ports cannot be read on ${process.platform}`)
    const [all, processes] = await Promise.all([probe.listeners(), probe.processes()])
    // Describing every listener is most of the cost on macOS.
    const listeners = only === 'every' ? all : all.filter(({ port }) => port === only)
    const wanted = new Set(listeners.flatMap(({ pid }) => pid ?? []))
    for (const { pid, name } of processes) if (isSessionHost(name)) wanted.add(pid)
    const details = await probe.describe([...wanted])
    return {
      attribution: new PortAttribution({ listeners, processes, details }, deps.podium()),
      folders: [...new Set([...details.values()].flatMap(({ cwd }) => cwd ?? []))],
    }
  }
  /** The same question asked while its reading runs shares it: two open panes cost one. */
  const read = (only: number | 'every'): Promise<Reading> => {
    const running = readings.get(only)
    if (running) return running
    const started = readMachine(only).finally(() => readings.delete(only))
    readings.set(only, started)
    return started
  }

  const portsOf = async (
    checkout: string,
    { attribution, folders }: Reading,
  ): Promise<PreviewPort[]> => {
    const root = await real(checkout)
    const held = new Set<string>()
    for (const folder of folders) if (await inCheckout(root, folder)) held.add(folder)
    const sessionIds = new Set<string>()
    for (const [sessionId, folder] of deps.sessionFolders())
      if (await inCheckout(root, await real(folder))) sessionIds.add(sessionId)
    return attribution
      .ports({
        runScripts: deps.runScripts(checkout),
        sessionIds,
        holds: (cwd) => held.has(cwd),
      })
      .slice(0, PREVIEW_PORTS_MAX)
  }

  return {
    supported: probe !== undefined,
    async find(checkout) {
      return await portsOf(checkout, await read('every'))
    },
    async refused(port) {
      return (await read(port)).attribution.refusal(port)
    },
    async check(checkout, port) {
      const machine = await read(port)
      const reason = machine.attribution.refusal(port)
      if (reason) return { state: 'refused', reason }
      const found = (await portsOf(checkout, machine)).find((each) => each.port === port)
      return found ? { state: 'found', port: found } : { state: 'not-verified' }
    },
  }
}
