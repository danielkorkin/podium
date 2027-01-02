/**
 * THE MENTION CHIP (POD-280), drawn once for the prompt editor and for every rendered message.
 * Plain DOM rather than a component: the editor puts it inside its own text, and a rendered
 * message is a string of HTML. The marks are still the app's own icon components, read as data.
 */
import { type IssueStatus, type Mention, parseMentionHref } from '@podium/model/browser'
import { isValidElement, type ReactNode } from 'react'
import { PriorityGlyph, StatusGlyph } from '@/features/issues/issue-glyphs'
import { agentFleetTileTint, agentIconFor } from '@/lib/agent-tone'

/** A mentioned task or session, as far as this device knows it. */
export interface RefFacts {
  readonly kind: 'issue' | 'session'
  readonly title?: string
  readonly status?: IssueStatus | null
  readonly agentKind?: string
}

const SVG = 'http://www.w3.org/2000/svg'
const ATTRIBUTES: Record<string, string> = {
  className: 'class',
  clipRule: 'clip-rule',
  fillRule: 'fill-rule',
  strokeWidth: 'stroke-width',
  strokeLinecap: 'stroke-linecap',
  strokeLinejoin: 'stroke-linejoin',
  strokeDasharray: 'stroke-dasharray',
}

/** An icon component's SVG as DOM. Icons are hook-free functions of their props. */
function drawIcon(node: ReactNode, into: Element): void {
  if (Array.isArray(node)) {
    for (const child of node) drawIcon(child, into)
    return
  }
  if (!isValidElement<Record<string, unknown>>(node)) return
  const { type, props } = node
  if (typeof type === 'function') {
    drawIcon((type as (props: unknown) => ReactNode)(props), into)
    return
  }
  // The chip names itself; a second name in its mark would be read twice.
  if (typeof type !== 'string' || type === 'title') {
    if (typeof type !== 'string') drawIcon(props.children as ReactNode, into)
    return
  }
  const element = document.createElementNS(SVG, type)
  for (const [name, value] of Object.entries(props)) {
    if (name === 'children' || value === undefined || value === null || value === false) continue
    if (name === 'role' || name.startsWith('aria-')) continue
    if (typeof value === 'string' || typeof value === 'number')
      element.setAttribute(ATTRIBUTES[name] ?? name, String(value))
  }
  drawIcon(props.children as ReactNode, element)
  into.append(element)
}

function strokeIcon(...paths: string[]): SVGElement {
  const svg = document.createElementNS(SVG, 'svg')
  for (const [name, value] of Object.entries({
    viewBox: '0 0 24 24',
    width: '14',
    height: '14',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  }))
    svg.setAttribute(name, value)
  for (const d of paths) {
    const path = document.createElementNS(SVG, 'path')
    path.setAttribute('d', d)
    svg.append(path)
  }
  return svg
}

function agentTile(kind: string): HTMLElement {
  const tile = document.createElement('span')
  tile.className = `mention-tile ${agentFleetTileTint(kind)}`
  const Icon = agentIconFor(kind) as ((props: unknown) => ReactNode) | undefined
  if (Icon) drawIcon(Icon({ size: 13 }), tile)
  else tile.textContent = kind.slice(0, 1).toUpperCase()
  return tile
}

function mark(of: Mention | RefFacts): Node | null {
  switch (of.kind) {
    case 'model':
    case 'agent':
      return agentTile(of.agent)
    case 'session':
      return of.agentKind ? agentTile(of.agentKind) : null
    case 'issue': {
      const holder = document.createElement('span')
      holder.className = 'mention-glyph'
      if (of.status) drawIcon(StatusGlyph({ status: of.status }), holder)
      return holder
    }
    case 'priority': {
      const holder = document.createElement('span')
      holder.className = 'mention-glyph'
      drawIcon(PriorityGlyph({ priority: of.priority }), holder)
      return holder
    }
    case 'effort':
      return strokeIcon('m12 14 4-4', 'M3.34 19a10 10 0 1 1 17.32 0')
    case 'branch':
      return strokeIcon(
        'M6 3v12',
        'M21 6a3 3 0 1 1-6 0a3 3 0 0 1 6 0',
        'M9 18a3 3 0 1 1-6 0a3 3 0 0 1 6 0',
        'M18 9a9 9 0 0 1-9 9',
      )
  }
}

/** The same mark for a menu row, which React draws. */
export function mentionMarkInto(holder: HTMLElement | null, of: Mention | RefFacts): void {
  holder?.replaceChildren(...[mark(of)].filter((node): node is Node => node !== null))
}

export function mentionChip(
  label: string,
  of: Mention | RefFacts,
  { applied = false, title }: { applied?: boolean; title?: string } = {},
): HTMLElement {
  const chip = document.createElement('span')
  chip.className = 'mention-chip'
  chip.dataset.mention = of.kind
  if (applied) chip.dataset.applied = 'true'
  if (title) chip.title = title
  const drawn = mark(of)
  if (drawn) {
    const holder = document.createElement('span')
    holder.className = 'mention-mark'
    holder.setAttribute('aria-hidden', 'true')
    holder.append(drawn)
    chip.append(holder)
  }
  const text = document.createElement('span')
  text.className = 'mention-label'
  text.textContent = label
  chip.append(text)
  return chip
}

/** Draw every mention link of sanitized HTML as its chip. */
export function drawMentionLinks(html: string): string {
  if (!html.includes('href="mention:')) return html
  const template = document.createElement('template')
  template.innerHTML = html
  for (const anchor of template.content.querySelectorAll('a[href^="mention:"]')) {
    const mention = parseMentionHref(anchor.getAttribute('href') ?? '')
    if (mention) anchor.replaceWith(mentionChip(anchor.textContent ?? '', mention))
    else anchor.replaceWith(...anchor.childNodes)
  }
  return template.innerHTML
}
