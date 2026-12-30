/**
 * WHAT A START MUST WAIT FOR (POD-9336): asked by a first start (`clone-start.ts`,
 * `session-start.ts`) and by a parked session's run (`login-start.ts`), which also lets the
 * waiting ones go. Apart from those, because `login-start.ts` starts them through `clone-start.ts`.
 */
import type { AgentKind, MachineId } from '@podium/model'
import type { SessionStore } from '../../store'
import type { SessionRow } from '../../store/types'
import { wakeOnUse } from '../cloud/power'
import { setupHoldOf } from '../cloud/project-hooks'
import { returnWaitOf } from '../cloud/return-refs'
import { sandboxLoginState, wantSandboxLogin } from '../machines/sandbox-login'
import { loginWaitId, type SandboxLoginPayload } from '../machines/sandbox-login-refs'

export type LoginHold =
  /** The row waits on `waitsOn`; `copy` is asked for in the same transaction ({@link wantHeld}). */
  | {
      readonly waitsOn: string
      readonly copy?: SandboxLoginPayload
      /** The row waits for this deleted sandbox to come back (POD-9333). */
      readonly back?: MachineId
    }
  | { readonly refused: string }

/** What `row`'s start must wait for on `machineId`; `undefined`: nothing, create the run. */
export async function loginHoldOf(
  store: SessionStore,
  row: Pick<SessionRow, 'agentKind' | 'ownerUserId' | 'credentialId' | 'id' | 'cwd'>,
  machineId: MachineId,
  cwd = row.cwd,
): Promise<LoginHold | undefined> {
  // First its sandbox, with the work in it; the login is asked again when that is back.
  const back = await returnWaitOf(store, machineId)
  if (back !== undefined) return { waitsOn: back, back: machineId }
  if (!row.ownerUserId) return undefined
  // A fresh start, a move, and a restored sandbox all pass this point once the code is ready.
  const setup = await setupHoldOf(store, row, machineId, cwd)
  if (setup) return setup
  const state = await sandboxLoginState(store, {
    machineId,
    harness: row.agentKind as AgentKind,
    ownerUserId: row.ownerUserId,
    credentialId: row.credentialId ?? null,
  })
  switch (state.kind) {
    case 'ready':
      return undefined
    case 'refused':
      return { refused: loginFailureSentence(state.message) }
    case 'sign-in':
      return {
        waitsOn: loginWaitId('sign-in', machineId, row.agentKind as AgentKind),
      }
    case 'copy':
      return {
        waitsOn: loginWaitId('copy', machineId, row.agentKind as AgentKind),
        copy: state.payload,
      }
  }
}

/** Ask for the copy a held start waits on, in the transaction that writes its wait. */
export async function wantHeld(
  store: SessionStore,
  hold: Exclude<LoginHold, { readonly refused: string }>,
  machineId: MachineId,
): Promise<void> {
  if (hold.copy) await wantSandboxLogin(store, hold.copy)
  // The run that would wake a sleeping sandbox is only made once the login is there, and the
  // login is only brought to one that is awake.
  await wakeOnUse(store, machineId)
  if (hold.back) {
    const { wantReturn } = await import('../cloud/return')
    await wantReturn(store, hold.back)
  }
}

export const loginFailureSentence = (reason: string): string => `Couldn't start: ${reason}`
