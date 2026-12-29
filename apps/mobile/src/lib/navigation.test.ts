import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MOBILE_HOME, MOBILE_TABS, tabLinkHref } from './navigation'

describe('mobile navigation', () => {
  it('opens on Work and exposes the five tabs', () => {
    expect(MOBILE_HOME).toBe('/work')
    expect(MOBILE_TABS).toEqual([
      { name: 'work', title: 'Work' },
      { name: 'issues', title: 'Tasks' },
      { name: 'projects', title: 'Projects' },
      { name: 'usage', title: 'Usage' },
      { name: 'search', title: 'Search' },
    ])
    expect(MOBILE_TABS.map((tab) => String(tab.name))).not.toContain('index')
    expect(MOBILE_TABS.map((tab) => String(tab.title))).not.toContain('Tray')
  })

  it('has no hidden Tray tab route for a deep link to reopen', () => {
    const tabsRoot = resolve(process.cwd(), 'app/(tabs)')
    const routes = readdirSync(tabsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
    expect(routes).toEqual(['issues', 'projects', 'search', 'usage', 'work'])
    for (const route of routes) {
      expect(existsSync(resolve(tabsRoot, route, 'index.tsx'))).toBe(true)
      expect(existsSync(resolve(tabsRoot, route, '_layout.tsx'))).toBe(true)
      expect(existsSync(resolve(tabsRoot, route, '_layout.web.tsx'))).toBe(true)
    }
  })

  it.each([
    ['podium://work', '/work'],
    ['podium:///tasks', '/issues'],
    ['podium://issues', '/issues'],
    ['podium:///projects/', '/projects'],
    ['PODIUM://Usage', '/usage'],
    ['podium:///pulse', '/usage'],
    ['podium://search', '/search'],
    ['podium:///settings', '/settings'],
  ])('%s opens %s', (link, href) => {
    expect(tabLinkHref(link)).toBe(href)
  })

  it.each([
    'podium://issues/POD-1',
    'podium://pair',
    'podium://signed-in?code=abc',
    'podium://constructor',
    'https://podium.example/usage',
    '/usage',
  ])('leaves %s to its own handler', (link) => {
    expect(tabLinkHref(link)).toBeNull()
  })
})
