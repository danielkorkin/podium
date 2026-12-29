/**
 * WHERE A SCRIPT CAN SET THE SIGN-IN'S COOKIE NAME (WebKit: every iPhone browser, and Safari), an
 * app on the second port could sign a signed-out browser in as SOMEBODY ELSE of this server
 * (POD-24, tested). That needs a second person's sign-in, so such a browser sees previews there
 * only while this server has exactly one person. Without this rule it would see none: to drop it,
 * have {@link hasOnePerson} answer false.
 */
import type { WorkspaceIdentity } from '@podium/identity'

export const TOO_MANY_PEOPLE =
  'This browser (Safari, or any browser on an iPhone or iPad) shows previews here only while the server has one person. Use Chrome or Edge on a computer or an Android phone, or ask an administrator for a preview domain.'

/** What an admin reads before inviting the second person. */
export const INVITE_ENDS_PREVIEWS =
  'Live previews on iPhone, iPad and Safari end with this invitation: here they work only while the server has one person. Chrome and Edge keep them.'

/** Everybody who could get a sign-in counts, invited and disabled people too. Read, never kept. */
export async function hasOnePerson(
  identity: Pick<WorkspaceIdentity, 'memberships' | 'core'>,
): Promise<boolean> {
  if (identity.core.capabilities().selfSignUp) return false
  const people = await identity.memberships.list()
  return people.filter(({ status }) => status !== 'removed').length === 1
}
