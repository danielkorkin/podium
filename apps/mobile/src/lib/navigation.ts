export const MOBILE_HOME = '/work' as const

/** The tabs, in order. `issues` is the route's old name; people see Tasks. */
export const MOBILE_TABS = [
  { name: 'work', title: 'Work' },
  { name: 'issues', title: 'Tasks' },
  { name: 'projects', title: 'Projects' },
  { name: 'usage', title: 'Usage' },
  { name: 'search', title: 'Search' },
] as const

/** What a link may call a tab, or Settings: today's names, the route names, and older ones. */
const TAB_LINKS: Readonly<Record<string, string>> = {
  work: '/work',
  tasks: '/issues',
  issues: '/issues',
  projects: '/projects',
  usage: '/usage',
  pulse: '/usage',
  search: '/search',
  settings: '/settings',
}

/**
 * The screen a bare tab link opens: `podium://usage` and `podium:///usage` alike. Null for
 * anything with more to it, such as `podium://issues/POD-1`, which is a link to that task.
 */
export function tabLinkHref(raw: string): string | null {
  const match = /^podium:\/\/\/?([a-z]+)\/?$/i.exec(raw.trim())
  const name = match?.[1]?.toLowerCase()
  return name && Object.hasOwn(TAB_LINKS, name) ? (TAB_LINKS[name] ?? null) : null
}
