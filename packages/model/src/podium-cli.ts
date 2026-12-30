/**
 * WHAT EACH `podium` COMMAND REACHES (POD-156), for a rule that decides on a command line it did
 * not run: away mode's policy (`apps/server/src/modules/away/policy.ts`).
 *
 * - `work`: in an agent's session it goes through the daemon's relay, so the server checks it
 *   against that agent's rights. Nothing on the machine changes.
 * - `read`: shows something and changes nothing.
 * - `machine`: changes this machine, its Podium or its data, or runs as whoever is signed in
 *   there. No agent's rights are checked.
 * - `person`: gives access that is the person's, or acts in their name.
 *
 * TOTAL: `apps/cli/src/podium-cli-reach.test.ts` reads the CLI's commands and fails on one that is
 * missing here. A command or subcommand this table does not name counts as `machine`.
 */
export type PodiumReach = 'work' | 'read' | 'machine' | 'person'

/** A command's subcommands, with `''` for any that is not named. */
type BySubcommand = Readonly<Record<string, PodiumReach>>

export const PODIUM_COMMAND_REACH: Readonly<Record<string, PodiumReach | BySubcommand>> = {
  agent: 'work',
  approval: 'work',
  automation: 'work',
  command: 'work',
  concertmaster: 'work',
  issue: 'work',
  lock: 'work',
  mail: 'work',
  memory: 'work',
  'merge-lock': 'work',
  monitor: 'work',
  offer: 'work',
  overseer: 'work',
  session: 'work',
  workflow: 'work',

  help: 'read',
  '--help': 'read',
  '-h': 'read',
  perf: 'read',
  quota: 'read',
  status: 'read',
  version: 'read',
  '--version': 'read',
  '-v': 'read',
  doctor: 'read',
  // A component's name reads its log; these write a file or change what is logged.
  logs: { '': 'read', 'export-crash': 'machine', level: 'machine', 'daemon-level': 'machine' },
  machine: { '': 'machine', list: 'read', status: 'read' },
  machines: { '': 'machine', list: 'read' },

  // Whether they are away, and who decides then, is the person's alone; an agent may look.
  away: { '': 'person', status: 'read' },
  // Signs in, or makes a sign-in that is the person's own.
  auth: 'person',
  // It prints a login for git that is the person's own.
  'git-credential': 'person',
  // It runs as the person signed in on this machine, not as the calling agent.
  interactions: { '': 'person', list: 'read' },
  'update-key': { '': 'machine', trust: 'person' },

  '--desktop-payload-startup': 'machine',
  all: 'machine',
  'all-in-one': 'machine',
  channel: 'machine',
  client: 'machine',
  daemon: 'machine',
  // It clicks and types on the machine's desktop.
  desktop: 'machine',
  'install-finish': 'machine',
  instance: 'machine',
  janitor: 'machine',
  'join-config': 'machine',
  // It makes the machine's key when there is none.
  'machine-key': 'machine',
  'move-recover': 'machine',
  parent: 'machine',
  // It writes the machine's harness configuration files.
  profile: 'machine',
  profiles: 'machine',
  restart: 'machine',
  server: 'machine',
  'server-transfer-promote': 'machine',
  'server-transfer-retire-daemon': 'machine',
  'set-server': 'machine',
  setup: 'machine',
  stop: 'machine',
  supervisor: 'machine',
  telemetry: 'machine',
  tunnel: 'machine',
  uninstall: 'machine',
  update: 'machine',
  vault: 'machine',
  // Checkouts and their files.
  workspace: 'machine',
  worktree: 'machine',
}

/** Options that start, repair or redirect a Podium, whatever command they stand on. */
const CHANGES = /^--(?:takeover|fix|repair|instance|server|reconfigure)(?:=|$)/

/** What `podium <args>` reaches. Without a command it starts Podium. */
export function podiumReach(args: readonly string[]): PodiumReach {
  const [command = '', sub = ''] = args
  const entry = Object.hasOwn(PODIUM_COMMAND_REACH, command)
    ? PODIUM_COMMAND_REACH[command]
    : undefined
  if (entry === undefined) return 'machine'
  const reach =
    typeof entry === 'string'
      ? entry
      : ((Object.hasOwn(entry, sub) ? entry[sub] : entry['']) ?? 'machine')
  return reach !== 'person' && args.some((arg) => CHANGES.test(arg)) ? 'machine' : reach
}
