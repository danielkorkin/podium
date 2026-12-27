import { userInfo } from 'node:os'
import type { HarnessAccountScope } from '../../manifest.js'
import { claudeKeychainSeams } from './credentials.js'
import { ClaudeKeychainCredentialStore } from './keychain-credential-store.js'
import type { SecurityRunner } from './keychain-security.js'

function osUsername(): string | undefined {
  try {
    return userInfo().username
  } catch {
    return undefined
  }
}

/**
 * The account's Claude login blob from the macOS Keychain (the same JSON
 * `.credentials.json` holds), through the store the credential inventory uses:
 * it names the item Claude Code itself writes for this account
 * (`Claude Code-credentials`, or its `-<hash>` form under `CLAUDE_CONFIG_DIR`,
 * as in a Podium home). Null when there is no item or it cannot be read.
 * Read only; nothing is written. Callers check the platform.
 */
export async function readClaudeKeychainLogin(
  account: HarnessAccountScope,
  opts: {
    runner?: SecurityRunner
    /** Whether a `CLAUDE_CONFIG_DIR` account with no item of its own may
     *  answer with the default account's. */
    allowLegacyFallback: boolean
  },
): Promise<string | null> {
  try {
    // The item's account name when the env carries no USER, as the
    // credential inventory names it.
    const username = osUsername()
    const runner = opts.runner ?? claudeKeychainSeams.runner
    const store = new ClaudeKeychainCredentialStore({
      home: account.home,
      env: account.env,
      allowLegacyFallback: opts.allowLegacyFallback,
      ...(username ? { osUsername: username } : {}),
      ...(runner ? { runner } : {}),
    })
    const read = await store.read()
    if (read.state !== 'present') return null
    try {
      return read.contents.toString('utf8')
    } finally {
      read.contents.fill(0)
    }
  } catch {
    return null
  }
}
