/**
 * PATHS THAT STAY IN A CHECKOUT (POD-18), judged on disk: a link can lead out of a folder that a
 * path's text stays in. Used at both ends of a copy, for the project file, and for test results.
 */
import { lstat, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { isCheckoutRelativePath } from '@podium/protocol'

const within = (root: string, path: string): boolean => {
  const rest = relative(root, path)
  return rest !== '' && rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest)
}

/**
 * The real path of the plain file `path` names in the checkout at `root`, or `undefined`: nothing
 * there, not a plain file, or outside the checkout once links are followed.
 */
export async function resolveInsideCheckout(
  root: string,
  path: string,
): Promise<string | undefined> {
  if (!isCheckoutRelativePath(path)) return undefined
  try {
    const real = await realpath(join(root, path))
    if (!within(await realpath(root), real)) return undefined
    return (await stat(real)).isFile() ? real : undefined
  } catch {
    return undefined
  }
}

/**
 * Whether a new file may be made at `path`: the nearest folder that exists on the way is inside
 * the checkout once links are followed. A dangling link on the way refuses.
 */
export async function mayCreateInsideCheckout(root: string, path: string): Promise<boolean> {
  if (!isCheckoutRelativePath(path)) return false
  const realRoot = await realpath(root)
  let at = dirname(join(realRoot, path))
  for (;;) {
    const found = await lstat(at).catch(() => undefined)
    if (found) {
      try {
        const real = await realpath(at)
        return (real === realRoot || within(realRoot, real)) && (await stat(real)).isDirectory()
      } catch {
        return false
      }
    }
    const parent = dirname(at)
    if (parent === at) return false
    at = parent
  }
}
