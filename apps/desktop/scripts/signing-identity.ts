/**
 * Which code-signing identity a macOS desktop build uses.
 *
 * macOS files each privacy approval (Documents, Desktop, screen recording…) under the
 * bundle id plus the app's code requirement. For an ad-hoc signature that requirement is the
 * hash of one exact build, so every rebuild asks again. Worse, agent sessions outlive the app
 * that started them and still count as the OLD build: the two builds then replace each
 * other's approval on every file access, and the user gets a stream of prompts. A certificate
 * gives every build the same requirement, so one approval covers them all.
 *
 * So a local build uses a certificate from the keychain when there is one. CI never guesses:
 * a release with a missing identity must fail verify-macos-signing.sh.
 */
import { execFileSync } from 'node:child_process'

export const AD_HOC = '-'

/** Best first: the release kind of certificate, then the free one Xcode creates. */
const KINDS = ['Developer ID Application: ', 'Apple Development: ']

/**
 * Pick from `security find-identity -v -p codesigning` output. Returns the certificate's hash,
 * because a renewed certificate shares its name with the old one and codesign refuses an
 * ambiguous name.
 */
export function pickIdentity(findIdentityOutput: string): string | null {
  const found = [...findIdentityOutput.matchAll(/^\s*\d+\) ([0-9A-F]{40}) "(.+)"/gm)].map(
    ([, hash, name]) => ({ hash: hash as string, name: name as string }),
  )
  for (const kind of KINDS) {
    // Sorted so several certificates still give the same choice on every build.
    const [first] = found
      .filter(({ name }) => name.startsWith(kind))
      .sort((a, b) => a.name.localeCompare(b.name) || a.hash.localeCompare(b.hash))
    if (first) return first.hash
  }
  return null
}

const findIdentities = (): string => {
  try {
    return execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
      encoding: 'utf8',
    })
  } catch {
    return ''
  }
}

/** `APPLE_SIGNING_IDENTITY` wins; set it to `-` to force an ad-hoc local build. */
export function resolveSigningIdentity(
  env: Record<string, string | undefined> = process.env,
  listIdentities: () => string = findIdentities,
): string {
  const explicit = env.APPLE_SIGNING_IDENTITY?.trim()
  if (explicit) return explicit
  if (env.CI) return AD_HOC
  return pickIdentity(listIdentities()) ?? AD_HOC
}
