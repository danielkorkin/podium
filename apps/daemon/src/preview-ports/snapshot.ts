/**
 * WHAT THE OPERATING SYSTEM SAYS ABOUT LISTENING PORTS (live previews, POD-26): one interface,
 * implemented for Linux (`linux.ts`), macOS (`macos.ts`) and Windows (`windows.ts`). Facts only;
 * whose port it is belongs to `attribute.ts`.
 */

/** One listening TCP socket. */
export interface Listener {
  readonly port: number
  /** The bound address; `0.0.0.0` and `::` for every address. */
  readonly address: string
  /** Absent when this user may not see the owner (another user's or root's process). */
  readonly pid?: number
}

export interface ProcessRow {
  readonly pid: number
  readonly ppid: number
  /** The program's file name, without its folder. */
  readonly name: string
}

/** What is read only for the few processes that matter. Each field is absent when unreadable. */
export interface ProcessDetail {
  readonly command?: string
  readonly cwd?: string
  /** `PODIUM_SESSION_ID` from its environment: names the session of a detached process. */
  readonly sessionId?: string
  /** `NODE_OPTIONS` and `BUN_INSPECT`, which can open a debugger. */
  readonly debugOptions?: string
  readonly cgroup?: string
}

export interface PortProbe {
  listeners(): Promise<Listener[]>
  processes(): Promise<ProcessRow[]>
  /** A process that ended meanwhile is left out. */
  describe(pids: readonly number[]): Promise<Map<number, ProcessDetail>>
}
