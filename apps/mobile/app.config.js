const production = require('../../packages/client-core/src/accounts/hosted-origins.json')
const { iosIdentity } = require('./release/ios-identity')

function stagingOrigins() {
  const api = process.env.PODIUM_STAGING_API_ORIGIN
  const app = process.env.PODIUM_STAGING_APP_ORIGIN
  for (const value of [api, app]) {
    if (
      !value ||
      !value.startsWith('https://') ||
      new URL(value).origin !== value ||
      value === production.api ||
      value === production.app
    ) {
      throw new Error('Provide staging API and app HTTPS origins without a trailing slash.')
    }
  }
  return { api, app, signIn: `${app}/account/sign-in` }
}

/** Writes the signing identity, Podium's own or a self-builder's, into every place that names it. */
function withIosIdentity(config) {
  if (!config.ios) return config
  const { bundleId, teamId, appGroup, widgetBundleId, push } = iosIdentity(config.ios)
  const options = {
    './plugins/with-push-capability': { enabled: push },
    'expo-widgets': {
      bundleIdentifier: widgetBundleId,
      groupIdentifier: appGroup,
      ...(push ? {} : { enablePushNotifications: false }),
    },
  }
  return {
    ...config,
    ios: { ...config.ios, bundleIdentifier: bundleId, appleTeamId: teamId },
    plugins: config.plugins?.map((plugin) => {
      const [name, given] = Array.isArray(plugin) ? plugin : [plugin]
      return options[name] ? [name, { ...given, ...options[name] }] : plugin
    }),
  }
}

// EAS supplies profile env both when resolving config locally and on the builder.
// Store builds never read staging endpoints, even in a shared build environment.
module.exports = ({ config }) => {
  const stage = process.env.PODIUM_CLOUD_STAGE ?? 'production'
  const profile = process.env.EAS_BUILD_PROFILE
  const staging = stage === 'staging'
  if ((!staging && stage !== 'production') || (profile && staging !== (profile === 'staging')))
    throw new Error('Cloud stage does not match the EAS build profile.')
  return {
    ...withIosIdentity(config),
    extra: {
      ...config.extra,
      hostedOrigins: staging ? stagingOrigins() : production,
      cloudAvailable: process.env.PODIUM_CLOUD_AVAILABLE !== '0',
      staging,
    },
  }
}
