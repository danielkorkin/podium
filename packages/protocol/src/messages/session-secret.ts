import { z } from 'zod'

/** The most characters of one secret: a private key or a service account file fits. */
export const SESSION_SECRET_MAX = 64 * 1024

/** A secret's name is also its file's name and a usable environment variable. */
export const SessionSecretName = z
  .string()
  .max(64)
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/)

/**
 * A 1Password secret reference, `op://vault/item/[section/]field`, with its optional query.
 * Only the characters 1Password allows in one; anything else is named by its id there.
 */
export const OnePasswordReference = z
  .string()
  .max(1024)
  .regex(/^op:\/\/[\w. -]+(?:\/[\w. -]+){2,3}(?:\?[\w.=&-]+)?$/)

/** The value itself, or where 1Password on the session's machine finds it. */
export const SessionSecretSource = z.union([
  z.object({ value: z.string().min(1).max(SESSION_SECRET_MAX) }),
  z.object({ reference: OnePasswordReference }),
])
export type SessionSecretSource = z.infer<typeof SessionSecretSource>
