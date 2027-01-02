/**
 * Run the Tauri CLI with the signing identity stage-sidecar.ts used for the payload, so a
 * local macOS build signs the app and its payload alike. See signing-identity.ts.
 */
import { spawnSync } from 'node:child_process'
import { AD_HOC, resolveSigningIdentity } from './signing-identity'

const env = { ...process.env }
if (process.platform === 'darwin' && !env.APPLE_SIGNING_IDENTITY?.trim() && !env.CI) {
  const identity = resolveSigningIdentity()
  env.APPLE_SIGNING_IDENTITY = identity
  if (identity === AD_HOC)
    console.warn(
      '[tauri] no signing certificate in the keychain: macOS will ask for folder access again after every rebuild. ' +
        'Create one in Xcode > Settings > Accounts > Manage Certificates.',
    )
}

const result = spawnSync('tauri', process.argv.slice(2), {
  stdio: 'inherit',
  env,
  shell: process.platform === 'win32',
})
if (result.error) throw result.error
process.exit(result.status ?? 1)
