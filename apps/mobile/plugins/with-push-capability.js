const { withEntitlementsPlist } = require('expo/config-plugins')

/**
 * expo-widgets and expo-notifications both add the push entitlement, whatever their options say.
 * A free Apple account cannot sign it, so a build with PODIUM_IOS_PUSH=0 has to drop it again.
 *
 * Listed before those two in app.json: the plugin listed first runs last. The value stays
 * `development`; Xcode's automatic signing and release/manual-signing.py set `production`.
 */
module.exports = function withPushCapability(config, { enabled = true } = {}) {
  if (enabled) return config
  return withEntitlementsPlist(config, (next) => {
    delete next.modResults['aps-environment']
    return next
  })
}
