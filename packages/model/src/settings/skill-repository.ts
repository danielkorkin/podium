/**
 * WHERE SKILLS CAN BE ADDED FROM: a git repository, named the ways people have it at hand:
 * `owner/repo`, a page on GitHub, GitLab or skills.sh, a git address, or the whole
 * `npx skills add …` command a catalogue shows. Pure text: nothing is fetched here.
 */

// Every runtime this loads in has it; the shared packages take no DOM types.
interface ParsedUrl {
  readonly protocol: string
  readonly username: string
  readonly password: string
  readonly host: string
  readonly hostname: string
  readonly origin: string
  readonly pathname: string
  readonly search: string
  readonly hash: string
}
declare const URL: { new (value: string): ParsedUrl }

export interface SkillRepository {
  readonly kind: 'github' | 'gitlab' | 'git'
  /** What git fetches: https or ssh, never with a password in it. */
  readonly url: string
  /** `owner/repo` on GitHub, else the address. */
  readonly label: string
  /** A branch, tag or commit. */
  readonly ref?: string
  /** Only skills below this folder. */
  readonly path?: string
  /** The one skill asked for. */
  readonly skill?: string
}

const OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/
const NAME = /^[A-Za-z0-9._-]{1,100}$/
const REF = /^(?!-)[A-Za-z0-9._/@+-]{1,200}$/
const COMMAND =
  /^(?:npx|bunx|pnpx|pnpm dlx|yarn dlx)\s+(?:(?:-y|--yes)\s+)?skills(?:@\S+)?\s+add\s+/

const decoded = (part: string): string => {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

/** A folder below the repository's top; `undefined` when it would leave it. */
function folder(parts: readonly string[]): string | undefined {
  if (parts.some((part) => part === '..' || part === '.' || part.includes('\\'))) return undefined
  const path = parts.filter(Boolean).join('/')
  return path === 'SKILL.md' ? '' : path.replace(/\/SKILL\.md$/, '')
}

function github(
  owner: string | undefined,
  repo: string | undefined,
  more: { ref?: string; parts?: readonly string[]; skill?: string } = {},
): SkillRepository | undefined {
  const name = repo?.replace(/\.git$/, '')
  if (!owner || !name || !OWNER.test(owner) || !NAME.test(name) || /^\.+$/.test(name))
    return undefined
  if (more.ref !== undefined && !REF.test(more.ref)) return undefined
  const path = folder(more.parts ?? [])
  if (path === undefined) return undefined
  return {
    kind: 'github',
    url: `https://github.com/${owner}/${name}.git`,
    label: `${owner}/${name}`,
    ...(more.ref ? { ref: more.ref } : {}),
    ...(path ? { path } : {}),
    ...(more.skill ? { skill: more.skill } : {}),
  }
}

function fromAddress(text: string): SkillRepository | undefined {
  let url: ParsedUrl
  try {
    url = new URL(text)
  } catch {
    return undefined
  }
  // A password in an address would be saved with the request.
  if (url.password || (url.protocol === 'https:' && url.username) || url.search) return undefined
  const ref = url.hash ? decoded(url.hash.slice(1)) : undefined
  if (ref !== undefined && !REF.test(ref)) return undefined
  const parts = url.pathname.split('/').filter(Boolean).map(decoded)
  const host = url.hostname.replace(/^www\./, '')
  if (url.protocol === 'ssh:') {
    const address = `ssh://${url.username ? `${url.username}@` : ''}${url.host}${url.pathname}`
    return parts.length
      ? { kind: 'git', url: address, label: address, ...(ref && { ref }) }
      : undefined
  }
  if (url.protocol !== 'https:') return undefined
  if (host === 'skills.sh') {
    // The page of one skill, or of a repository's skills.
    if (parts.length < 2 || parts.length > 3) return undefined
    return github(parts[0], parts[1], parts[2] ? { skill: parts[2] } : {})
  }
  if (host === 'github.com') {
    const [owner, repo, view, at, ...below] = parts
    if (view === undefined) return github(owner, repo, ref ? { ref } : {})
    if ((view !== 'tree' && view !== 'blob') || !at) return undefined
    return github(owner, repo, { ref: at, parts: below })
  }
  const dash = parts.indexOf('-')
  if (dash > 1 && parts[dash + 1] === 'tree' && parts[dash + 2]) {
    const path = folder(parts.slice(dash + 3))
    const at = parts[dash + 2] as string
    if (path === undefined || !REF.test(at)) return undefined
    const address = `${url.origin}/${parts.slice(0, dash).join('/')}.git`
    return {
      kind: host === 'gitlab.com' ? 'gitlab' : 'git',
      url: address,
      label: address,
      ref: at,
      ...(path ? { path } : {}),
    }
  }
  if (parts.length < 2) return undefined
  const address = `${url.origin}${url.pathname.replace(/\/$/, '')}`
  return {
    kind: host === 'gitlab.com' ? 'gitlab' : 'git',
    url: address,
    label: address,
    ...(ref ? { ref } : {}),
  }
}

/** The repository `text` names, or `undefined` when it is not one (a word to search for). */
export function skillRepository(text: string): SkillRepository | undefined {
  const trimmed = text.trim()
  if (trimmed === '' || trimmed.length > 2048) return undefined
  if (COMMAND.test(trimmed)) {
    const words = trimmed.replace(COMMAND, '').split(/\s+/)
    const from = words.find((word, i) => !word.startsWith('-') && !words[i - 1]?.startsWith('-'))
    const at = words.findIndex((word) => word === '--skill' || word === '-s')
    const skill =
      at >= 0
        ? words[at + 1]
        : words.find((word) => word.startsWith('--skill='))?.slice('--skill='.length)
    // The address may also be the first word after a switch that takes no value.
    const source = skillRepository(from ?? words.find((word) => word.includes('/')) ?? '')
    const name = skill?.replaceAll(/["']/g, '')
    return source && name && name !== '*' ? { ...source, skill: name } : source
  }
  if (/\s/.test(trimmed)) return undefined
  if (trimmed.includes('://')) return fromAddress(trimmed)
  const ssh = /^([A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[A-Za-z0-9._~/-]+?)(?:#(.+))?$/.exec(trimmed)
  if (ssh) {
    const [, address = '', ref] = ssh
    if (ref !== undefined && !REF.test(ref)) return undefined
    return { kind: 'git', url: address, label: address, ...(ref ? { ref } : {}) }
  }
  if (/^(?:github\.com|gitlab\.com|skills\.sh)\//.test(trimmed))
    return fromAddress(`https://${trimmed}`)
  const [place = '', skill] = trimmed.split('@')
  const [owner, repo, ...parts] = place.split('/')
  return github(owner, repo, { parts, ...(skill ? { skill } : {}) })
}

/** The folder a skill of this name is kept in, as the `skills` command line program names it. */
export function skillFolderName(name: string): string | undefined {
  const plain = name
    .toLowerCase()
    .normalize('NFC')
    .replaceAll(/[^a-z0-9._]+/g, '-')
    .replaceAll(/^[.-]+|[.-]+$/g, '')
  return /[a-z0-9]/.test(plain) ? plain.slice(0, 128) : undefined
}
