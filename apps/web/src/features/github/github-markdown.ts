import { sanitizeMarkdownHtml } from '@/lib/markdown'
import { renderMarkdownUnsafe } from '@/lib/markdown-renderer'

/**
 * GITHUB MARKDOWN, WRITTEN BY STRANGERS. The shared sanitizer removes scripts, forms and styles;
 * this keeps only plain document elements on top of it. An image becomes a link, so reading an
 * issue never makes this browser contact an address its author chose. Only web links open.
 */
const TAGS = new Set(
  (
    'a p br hr h1 h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote pre code em strong b i u s del ins ' +
    'sub sup kbd samp var mark small span div table thead tbody tfoot tr th td caption details summary'
  ).split(' '),
)
const ATTRIBUTES = new Set(['align', 'colspan', 'rowspan', 'start', 'open'])
/** The classes the renderer itself writes; anyone else's could borrow the app's own styles. */
const CLASS = /^(?:language-[\w+#.-]+|chat-diff|diff-(?:add|del|hunk))$/

function webHref(raw: string | null): string | null {
  try {
    const url = new URL(raw ?? '')
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}
function link(anchor: HTMLAnchorElement, href: string): HTMLAnchorElement {
  anchor.setAttribute('href', href)
  anchor.setAttribute('target', '_blank')
  anchor.setAttribute('rel', 'noopener noreferrer')
  return anchor
}

export function renderGitHubMarkdown(text: string): string {
  const unsafe = renderMarkdownUnsafe(text)
    // The sanitizer drops form controls, which would lose what a task list says.
    .replace(/<input\b[^>]*type="checkbox"[^>]*>/g, (box) => (/\bchecked\b/.test(box) ? '☑' : '☐'))
  // A template's document is inert: nothing in it loads or runs.
  const template = document.createElement('template')
  template.innerHTML = sanitizeMarkdownHtml(unsafe)
  for (const element of [...template.content.querySelectorAll('*')]) {
    const tag = element.localName
    if (tag === 'img') {
      const label = element.getAttribute('alt')?.trim()
      const name = label ? `Image: ${label}` : 'Image'
      const href = webHref(element.getAttribute('src'))
      if (href && !element.closest('a')) {
        const anchor = link(document.createElement('a'), href)
        anchor.textContent = name
        element.replaceWith(anchor)
      } else element.replaceWith(name)
      continue
    }
    if (!TAGS.has(tag)) {
      element.replaceWith(...element.childNodes)
      continue
    }
    const href = tag === 'a' ? webHref(element.getAttribute('href')) : null
    const kept = [...element.classList].filter((name) => CLASS.test(name))
    for (const { name } of [...element.attributes])
      if (!ATTRIBUTES.has(name)) element.removeAttribute(name)
    // A box is the item's own mark, so it does without the bullet.
    if (tag === 'li' && /^\s*[☑☐]/.test(element.textContent ?? '')) kept.push('pgh-todo')
    if (kept.length) element.className = kept.join(' ')
    if (href) link(element as HTMLAnchorElement, href)
  }
  return template.innerHTML
}
