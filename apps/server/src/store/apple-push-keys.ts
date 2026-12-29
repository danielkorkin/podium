/** Where the Apple push configuration lies (POD-177): names only, for the files that must not
 *  import a repository. */

/** The sealed key with the IDs it signs under, in `workspace_secrets`. Not a settings secret. */
export const APPLE_PUSH_SIGNING_KEY = 'applePush.signingKey'

/** The public half, in `workspace_meta`: bundle ID, key ID, team ID and when it was set. */
export const APPLE_PUSH_CONFIG_KEY = 'applePush.config'
