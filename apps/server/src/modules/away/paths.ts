/**
 * WHERE A PATH LEADS (POD-248), for the policy of a time away: inside the session's folder, to a
 * secret, or to a file that gives an agent lasting rights. By its words alone: a symlink that
 * leaves the folder cannot be seen from the server.
 */

/** The words of a path are compared in lower case: on many disks `.SSH` is `.ssh`. */
const partsOf = (path: string): string[] => path.toLowerCase().split('/').filter(Boolean)

const slashes = (path: string): string => path.replace(/\\/g, '/')

const isAbsolute = (path: string): boolean => /^(?:\/|~|[A-Za-z]:)/.test(path)

/** The path with `.` and `..` gone, seen from `from`. A `~` stays; above it is above it. */
export function resolvePath(path: string, from: string): string {
  const full = isAbsolute(path) ? path : `${from}/${path}`
  const root = full.startsWith('/') ? '/' : ''
  const out: string[] = []
  for (const part of full.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..' && out.length > 0 && !/^(?:~.*|\.\.)$/.test(out.at(-1) as string)) out.pop()
    else if (part !== '..' || root === '') out.push(part)
  }
  return root + out.join('/')
}

const TEMPORARY = ['/tmp', '/private/tmp', '/var/tmp', '/var/folders', '/private/var/folders']

/** What is left of a path below this folder, or undefined when it is not below it. */
const below = (path: string, folder: string): string | undefined =>
  path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : undefined

/** A session's folder with nothing else in it than the project; a disk's root is none. */
const rootOf = (folder: string): string | undefined => {
  const root = resolvePath(slashes(folder), '/')
  return root === '/' || /^~$/.test(root) ? undefined : root
}

/** The path below the session's folder (`''` for the folder itself) or below the system's folder
 *  for temporary files; undefined when it is in neither. */
function inside(path: string, folder: string): string | undefined {
  const root = rootOf(folder)
  if (root === undefined) return undefined
  if (path === root) return ''
  for (const place of [root, ...TEMPORARY]) {
    const rest = below(path, place)
    if (rest !== undefined) return rest
  }
  return undefined
}

/** Folders and files that say what an agent may do, or that run by themselves: whoever writes one
 *  gives rights that last. */
const RIGHTS_FOLDERS = new Set(
  '.git .claude .codex .cursor .gemini .grok .opencode .agents .podium .husky .vscode .idea .devcontainer launchagents launchdaemons .ssh .gnupg .aws .kube .docker'.split(
    ' ',
  ),
)
const RIGHTS_FILES =
  /^(?:\.mcp\.json|\.claude\.json|opencode\.jsonc?|\.envrc|\.gitconfig|\.gitmodules|\.npmrc|\.yarnrc(?:\.yml)?|\.netrc|\.z(?:shrc|shenv|profile|login|logout)|\.bash(?:rc|_profile|_login|_logout|_aliases)|\.profile|\.inputrc|config\.fish|crontab)$/

/** Whether a change of this file gives lasting rights. */
export function givesRights(path: string): boolean {
  // Claude Code keeps whole checkouts in a folder of its own: they are projects.
  const parts = partsOf(slashes(path).replace(/(^|\/)\.claude\/worktrees\/[^/]+\//i, '$1'))
  return parts.some((part) => RIGHTS_FOLDERS.has(part) || RIGHTS_FILES.test(part))
}

/** Whether writing this path is ordinary: inside the folder or the temporary one, and neither a
 *  secret nor a file that gives rights. */
export function isOrdinaryWrite(path: string, folder: string, from = folder): boolean {
  const at = resolvePath(slashes(path), slashes(from))
  const rest = inside(at, folder)
  return rest !== undefined && rest !== '' && !givesRights(rest) && !isSecretName(partsOf(rest))
}

const SECRET_FOLDERS = new Set(
  '.ssh .gnupg .aws .azure .kube .docker .password-store .1password keychains gcloud .podium'.split(
    ' ',
  ),
)
const SECRET_FILES = [
  /^\.env(?!(?:\.\w+)*\.(?:example|sample|template|dist|defaults)$)(?:rc$|$|[.\-_])/,
  /\.(?:env|pem|key|p8|p12|pfx|jks|keystore|kdbx|ppk|keychain(?:-db)?)$/,
  /^id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?$/,
  /^\.?(?:netrc|npmrc|pypirc|pgpass|htpasswd|git-credentials|vault-token|claude\.json)$/,
  /^(?:.*[.\-_])?(?:credentials?|secrets?|tokens?|passwords?|auth|cookies|hook-secret)(?:\.(?:json|ya?ml|toml|ini|txt|cfg|conf|db|sqlite))?$/,
  /^service[-_]account.*\.json$/,
]
/** Folders of a project's code carry these names. */
const CODE_FOLDER = /(?:^|\/)(?:auth|tokens?|cookies)$/i

function isSecretName(parts: readonly string[]): boolean {
  const name = parts.at(-1) ?? ''
  return (
    parts.some((part) => SECRET_FOLDERS.has(part)) ||
    SECRET_FILES.some((file) => file.test(name)) ||
    parts.slice(0, -1).some((part) => /^\.env$/.test(part))
  )
}

/** Dot folders outside the project that hold programs and checkouts. */
const OPEN_DOT_FOLDERS = new Set('.worktrees .bun .nvm .rustup .github .cache .local'.split(' '))
/** Whole homes and disks: a search in one goes through every secret there. */
const WHOLE =
  /^(?:~[^/]*|\/|(?:\/(?:users|home)(?:\/[^/]+)?)|\/root|\/etc|\/var|\/private(?:\/etc|\/var)?|\/volumes(?:\/[^/]+)?|[a-z]:(?:\/users(?:\/[^/]+)?)?)$/
const CLOSED =
  /^(?:\/dev\/(?!(?:null|stdin|stdout|stderr)$)|\/proc\/|(?:\/private)?\/etc\/(?:shadow|sudoers|master\.passwd|ssh\/|ssl\/private)|(?:\/private)?\/var\/(?:db|root)\/)/

/** Whether reading this path may show a secret. Outside the folder every hidden place counts,
 *  and a person's `Library`: agents, browsers and Podium keep their state there. */
export function isSecretPath(path: string, folder: string, from = folder): boolean {
  const at = resolvePath(slashes(path), slashes(from))
  const rest = inside(at, folder)
  if (rest !== undefined) return isSecretName(partsOf(rest)) && !CODE_FOLDER.test(rest)
  const lower = at.toLowerCase()
  const parts = partsOf(at)
  return (
    WHOLE.test(lower) ||
    CLOSED.test(lower) ||
    isSecretName(parts) ||
    parts.some((part) => part.startsWith('.') && !OPEN_DOT_FOLDERS.has(part)) ||
    /^(?:~|\/users\/[^/]+)\/library(?:\/|$)/.test(lower) ||
    /\/appdata\//.test(lower)
  )
}
