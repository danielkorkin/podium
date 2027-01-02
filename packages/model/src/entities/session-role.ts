import { z } from 'zod'

/**
 * What a session is when it works for no task (`OVERSEER_ROLE`, POD-154). A kind, not a right:
 * the server resolves what such a session may do from its stored run, at every call. One schema
 * of its own, so that the authority audit (`representations/checks.ts`) can tell it from a role
 * that grants something.
 */
export const SessionRoleField = z.string()
