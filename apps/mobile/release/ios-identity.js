/**
 * WHO SIGNS THE iOS APP. app.json holds Podium's own identity; anyone who builds the app under
 * their own Apple team overrides it with environment variables, or with the untracked
 * `apps/mobile/.env.local`, which Expo reads on every command. No tracked file changes.
 *
 *   PODIUM_IOS_BUNDLE_ID   the app, such as com.example.podium
 *   PODIUM_IOS_TEAM_ID     the ten-character Apple team ID
 *   PODIUM_IOS_APP_GROUP   storage the app shares with its widgets; default group.<bundle ID>
 *   PODIUM_IOS_PUSH=0      build without the push capability, which a free Apple account lacks
 *
 * The widget extension is always <bundle ID>.widgets: Apple requires the app's ID as its prefix.
 * app.config.js and scripts/ios-release.ts both read it here. See docs/mobile-ios-release.md.
 */
const WIDGET_TARGET = 'ExpoWidgetsTarget'

const bundleIdPattern = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/

function iosIdentity(ios = {}, env = process.env) {
  const bundleId = env.PODIUM_IOS_BUNDLE_ID || ios.bundleIdentifier
  const teamId = env.PODIUM_IOS_TEAM_ID || ios.appleTeamId
  const appGroup = env.PODIUM_IOS_APP_GROUP || `group.${bundleId}`
  if (!bundleIdPattern.test(bundleId ?? ''))
    throw new Error(`PODIUM_IOS_BUNDLE_ID must look like com.example.podium, got "${bundleId}".`)
  if (!/^[A-Z0-9]{10}$/.test(teamId ?? ''))
    throw new Error(`PODIUM_IOS_TEAM_ID must be a ten-character Apple team ID, got "${teamId}".`)
  if (!appGroup.startsWith('group.') || !bundleIdPattern.test(appGroup))
    throw new Error(`PODIUM_IOS_APP_GROUP must start with "group.", got "${appGroup}".`)
  // Another team cannot register Podium's IDs, so a half-set override fails at signing with an
  // error about the wrong thing.
  if (teamId !== ios.appleTeamId && bundleId === ios.bundleIdentifier)
    throw new Error('Set PODIUM_IOS_BUNDLE_ID too: a bundle ID belongs to one Apple team.')
  return {
    bundleId,
    teamId,
    appGroup,
    widgetBundleId: `${bundleId}.widgets`,
    push: env.PODIUM_IOS_PUSH !== '0',
  }
}

module.exports = { WIDGET_TARGET, iosIdentity }
