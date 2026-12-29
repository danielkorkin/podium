/**
 * HOW A MONITOR NAMES A SIGN-IN OF A MACHINE'S OWN (POD-160): the plan of a session that runs on no
 * credential. Only this file builds or reads the name. What such a plan has left is for the
 * machine's custodian alone, as in `limitOffer`; `watchRefusal` asks.
 */
import { asMachineId, type MachineId } from '@podium/model'

const PREFIX = 'login:'

export const loginRef = (machineId: string, agent: string): string =>
  `${PREFIX}${machineId}:${agent}`

/** `undefined`: the ref names a credential. */
export function machineOfLoginRef(ref: string): MachineId | undefined {
  const end = ref.lastIndexOf(':')
  return ref.startsWith(PREFIX) && end > PREFIX.length
    ? asMachineId(ref.slice(PREFIX.length, end))
    : undefined
}
