/**
 * Run the Tauri CLI with the signing identity stage-sidecar.ts used for the payload, so a
 * local macOS build signs the app and its payload alike. See signing-identity.ts.
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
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

// A build goes through tauri-build.ts, which picks the CLI version for this system.
const [command, ...rest] = process.argv.slice(2)
const [program, args] =
  command === 'build'
    ? ['bun', [fileURLToPath(new URL('./tauri-build.ts', import.meta.url)), ...rest]]
    : ['tauri', process.argv.slice(2)]
const result = spawnSync(program, args, {
  stdio: 'inherit',
  env,
  shell: process.platform === 'win32',
})
if (result.error) throw result.error
process.exit(result.status ?? 1)
