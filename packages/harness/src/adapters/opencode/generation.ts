import { parseHarnessVersion } from '../../version-policy.js'

/**
 * Whether an installed `opencode` is the 2.x program, which keeps its login and
 * conversations differently from 1.x (measured, 2.6.7 and 1.19.6):
 *
 * - The login is rows of the `credential` table in its database. 1.x keeps it
 *   in `auth.json`, which 2.x reads once, when it creates or upgrades a
 *   database. So a second database is a signed-out one.
 * - `opencode` is a client of one background server per machine, which keeps
 *   the environment of whichever launch started it. `--standalone` gives a
 *   launch a private server that ends with it.
 * - `--session <id>` creates a conversation that does not exist yet; 1.x
 *   refuses it.
 *
 * A version nobody could read counts as 1.x. The preview builds
 * (`0.0.0-beta-…`) are the separate `opencode2` driver's, not this.
 */
export function isOpencode2(version: string | undefined): boolean {
  return (parseHarnessVersion(version ?? '')?.major ?? 0) >= 2
}
