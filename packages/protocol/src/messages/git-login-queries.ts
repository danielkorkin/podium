/**
 * A MEMBER'S OWN GIT LOGIN AND IDENTITY, AS A MACHINE QUERY ASKS FOR THEM (POD-9341): the request
 * and answer shapes of `git.credential.export` and `git.identity` (`machine-queries.ts`).
 *
 * Apart from the daemon-only frames of `git-credential.ts`, which build on these: every kind's
 * declaration is in the browser barrel, and those frames must not follow it there.
 */
import { z } from 'zod'

/**
 * A host and a path exactly as git's credential protocol may carry them. The protocol is lines of
 * `key=value`, so a line break in a value would let an address add an attribute of its own; no
 * control character, space or user part is accepted.
 */
export const GitCredentialHost = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::[0-9]{1,5})?$/u, 'not a host')
export const GitCredentialPath = z
  .string()
  .max(1024)
  .regex(/^[^\p{Cc}\s?#]*$/u, 'not a repository path')

/** What git asks for. `https` only: a login is never sent over a plain connection. */
export const GitCredentialAsk = z.object({
  protocol: z.literal('https'),
  host: GitCredentialHost,
  /** `owner/name.git`; absent when the caller does not know the repository. */
  path: GitCredentialPath.optional(),
})
export type GitCredentialAsk = z.infer<typeof GitCredentialAsk>

/** A user name or password git can be given: one line. */
export const CredentialLine = z
  .string()
  .min(1)
  .max(8192)
  .regex(/^[^\r\n\0]*$/u, 'more than one line')

/** One line of a git identity, without the characters git itself strips or refuses. */
export const GitIdentityLine = z
  .string()
  .min(1)
  .max(320)
  .regex(/^[^\p{Cc}<>]*$/u, 'not a git identity')

/** `git.credential.export`: the donor's own login for the address, or `found: false`. */
export const GitCredentialExportAnswer = z.object({
  found: z.boolean(),
  username: CredentialLine.optional(),
  password: CredentialLine.optional(),
})
export type GitCredentialExportAnswer = z.infer<typeof GitCredentialExportAnswer>

/** `git.identity`: the donor's global git identity; a part it has not set is absent. */
export const GitIdentityAnswer = z.object({
  name: GitIdentityLine.optional(),
  email: GitIdentityLine.optional(),
})
export type GitIdentityAnswer = z.infer<typeof GitIdentityAnswer>
