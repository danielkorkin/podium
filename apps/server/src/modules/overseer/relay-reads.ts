/** An overseer's own reads over the relay (POD-163, POD-164), its run and person from the capability. */
import type { SessionId, UserId } from '@podium/model'
import { TRPCError } from '@trpc/server'
import type { Capability } from '../../issue-authz'
import { NO_SUCH_PROCEDURE } from '../issues/relay-gate'
import {
  OverseerAgentsInput,
  OverseerLogInput,
  type OverseerReadPorts,
  overseerAgents,
  overseerLog,
  overseerPrompts,
  overseerStatus,
} from './reads'

type Caller = { readonly sessionId: SessionId; readonly person: UserId }

const READS: ReadonlyMap<
  string,
  (ports: OverseerReadPorts, caller: Caller, input: unknown) => Promise<unknown>
> = new Map([
  [
    'log',
    async ({ store }: OverseerReadPorts, caller: Caller, input: unknown): Promise<unknown> =>
      await overseerLog(store, caller, OverseerLogInput.parse(input)),
  ],
  ['status', async (ports, { person }) => await overseerStatus(ports, person)],
  [
    'agents',
    async (ports, { person }, input) =>
      await overseerAgents(ports, person, OverseerAgentsInput.parse(input)),
  ],
  ['prompts', async (ports, { person }) => await overseerPrompts(ports, person)],
])

export async function overseerRead(
  ports: OverseerReadPorts,
  capability: Pick<Capability, 'actorSessionId' | 'overseer' | 'onBehalfOf' | 'scope'>,
  proc: string,
  input: unknown,
): Promise<unknown> {
  const read = READS.get(proc)
  if (read === undefined) return NO_SUCH_PROCEDURE
  const { actorSessionId: sessionId, onBehalfOf: person } = capability
  // Its log stays readable for the handover (`overseer-rules.ts` refuses the others by then).
  const answer =
    sessionId && person && capability.overseer
      ? await read(ports, { sessionId, person }, input)
      : undefined
  if (answer === undefined)
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: `\`podium overseer ${proc}\` is only callable by an overseer whose run is open`,
    })
  return answer
}
