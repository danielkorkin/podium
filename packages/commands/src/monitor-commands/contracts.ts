/**
 * THE COMMANDS A PERSON APPROVED FOR COMMAND MONITORS (POD-161, POD-165): the settings screen's one
 * write. An approval is named by its content's hash, so one whose monitors are all gone can be taken
 * back too. A signed-in person's only, on their own rows; approving is the approval broker's.
 */
import { z } from 'zod'
import { type CommandDef, defineCommands } from '../framework'

export const monitorCommandsWithdrawInput = z
  .object({
    hash: z
      .string()
      .max(64)
      .regex(/^[0-9a-f]{64}$/),
  })
  .strict()

export const monitorCommandsCommands = defineCommands('monitorCommands', {
  withdraw: {
    input: monitorCommandsWithdrawInput,
    action: 'write',
    exposure: ['trpc'],
    conflict: 'single-writer',
    visibility: 'per-user-state',
    policy: { resource: 'per-user-state', scope: 'self', action: 'write' },
    cli: { summary: 'Take back your approval of a monitor’s command.' },
  },
} satisfies Record<'withdraw', CommandDef>)
