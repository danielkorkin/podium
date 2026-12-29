import type { BuiltinHarnessKind, MachineId } from '@podium/model'
import { asMachineId } from '@podium/model/browser'
import { Plus } from 'lucide-react'
import type { JSX } from 'react'
import { usePoolMachine } from '@/app/header-data'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu'
import { MENU_HINT } from '@/lib/menu-surface'
import { openSetupAgents, type SetupAgentsRequest } from './open-setup-agents'

type SetupMachine = { id: string; name: string }

export interface SetupAgentsMenuTarget {
  machineId?: string | null
  machines: readonly SetupMachine[]
  handBackKind?: SetupAgentsRequest['handBackKind']
  onStart?: (harness: BuiltinHarnessKind, machineId: MachineId) => void
}

/** Read progress from the target's shared inventory; menus own no install state. */
function InstallingHint({ machineId }: { machineId: string }): JSX.Element | null {
  const machine = usePoolMachine(machineId)
  const count =
    machine?.inventory?.agents.filter((agent) => agent.install?.managed?.installing).length ?? 0
  return count ? <span className={MENU_HINT}>{count} installing</span> : null
}

/** One footer for every agent menu. An unpinned
 * fleet asks for a machine first; the callback stays bound to that machine. */
export function SetupAgentsMenuItem({
  machineId,
  machines,
  handBackKind,
  onStart,
}: SetupAgentsMenuTarget): JSX.Element {
  const targetId = machineId ?? (machines.length === 1 ? machines[0]?.id : undefined)
  const open = (id: string): void => {
    const target = asMachineId(id)
    openSetupAgents({
      machineId: target,
      origin: 'menu',
      ...(handBackKind ? { handBackKind } : {}),
      ...(onStart ? { onStart: (harness: BuiltinHarnessKind) => onStart(harness, target) } : {}),
    })
  }
  const label = (
    <>
      <Plus className="size-3.5 flex-none text-text-dim" aria-hidden="true" />
      <span className="min-w-0 flex-1 whitespace-nowrap">Set up agents…</span>
      {targetId && <InstallingHint machineId={targetId} />}
    </>
  )
  return (
    <>
      <DropdownMenuSeparator />
      {targetId || machines.length === 0 ? (
        <DropdownMenuItem disabled={!targetId} onClick={() => targetId && open(targetId)}>
          {label}
        </DropdownMenuItem>
      ) : (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{label}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-56" aria-label="Choose machine">
            {machines.map((machine) => (
              <DropdownMenuItem key={machine.id} onClick={() => open(machine.id)}>
                <span className="min-w-0 flex-1 truncate">{machine.name}</span>
                <InstallingHint machineId={machine.id} />
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
    </>
  )
}
