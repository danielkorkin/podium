/**
 * THE SCRIPT PODIUM PUTS INTO A PREVIEWED PAGE (POD-9), and how it gets there.
 *
 * It answers what Podium asks about the element at a place in the page (`preview-page.ts` in
 * `@podium/protocol`), and does nothing until it is asked. It listens to its frame's parent only,
 * and only when that is one of the pages that may show the preview. In a tab of its own it stops
 * at once. It runs among the app's own scripts, so it is trusted with nothing: Podium believes no
 * answer, and the script never learns what the person writes.
 *
 * Only a page load gets it. Such a request is sent on without `Accept-Encoding`, so the page can
 * be read here, and one `<script src>` goes in front of the page's own scripts. The tag removes
 * itself before any of them runs, so a framework finds the document it rendered. An app whose
 * content policy refuses the script loses pointing at elements, and nothing else.
 */
import {
  PREVIEW_PAGE_LIMITS,
  PREVIEW_PAGE_SCRIPT_PATH,
  PREVIEW_PICTURE_MAX_SIDE,
  type PreviewHeaders,
} from '@podium/protocol'

/** A page says where its head starts within this many bytes, or gets no script. */
const MAX_START_BYTES = 16 * 1024

/** A page the browser shows, in a frame or a tab; never what a script fetches. */
export function isPageLoad(request: Request): boolean {
  if (request.method !== 'GET') return false
  const destination = request.headers.get('sec-fetch-dest')
  // Safari leaves the header out at an address without HTTPS.
  if (destination === null) return /\btext\/html\b/.test(request.headers.get('accept') ?? '')
  return destination === 'document' || destination === 'iframe' || destination === 'frame'
}

/** The request's headers, asking for a page that is not compressed. */
export const askedPlain = (headers: PreviewHeaders): PreviewHeaders => [
  ...headers.filter(([name]) => name.toLowerCase() !== 'accept-encoding'),
  ['accept-encoding', 'identity'],
]

/** Where the tag `text` starts with ends; -1 while it has no end. A `>` in quotes is not one. */
function tagEnd(text: string, from: number): number {
  let quote = ''
  for (let at = from; at < text.length; at++) {
    const char = text[at] as string
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '>') return at + 1
  }
  return -1
}

/**
 * Where the script goes: after the doctype, `<html>` and `<head>` as far as the page has them.
 * Undefined while more of the page is needed to say.
 */
export function scriptPlace(text: string, ended: boolean): number | undefined {
  // The mark some editors put in front, as its three bytes read one by one.
  let place = text.startsWith('\u00ef\u00bb\u00bf') ? 3 : 0
  let at = place
  while (true) {
    while (/\s/.test(text[at] ?? '')) at += 1
    if (text.startsWith('<!--', at)) {
      const end = text.indexOf('-->', at + 4)
      if (end < 0) return ended ? place : undefined
      at = end + 3
      continue
    }
    const start = text.slice(at, at + 10)
    if (start.length < 10 && !ended) return undefined
    const tag = /^<(!doctype|html|head)(?=[\s>/])/i.exec(start)?.[1]?.toLowerCase()
    if (!tag) return place
    const end = tagEnd(text, at)
    if (end < 0) return ended ? place : undefined
    place = at = end
    if (tag === 'head') return place
  }
}

/**
 * The answer's body with the script in it, when it is a page that can be read here. `headers` are
 * the ones the browser gets, and lose the length that is no longer true.
 */
export function withPageScript(
  headers: Headers,
  body: ReadableStream<Uint8Array>,
  shownBy: Iterable<string>,
): ReadableStream<Uint8Array> {
  const type = headers.get('content-type') ?? ''
  const encoding = headers.get('content-encoding') ?? 'identity'
  if (!/^\s*text\/html\b/i.test(type) || /utf-?16/i.test(type) || encoding !== 'identity')
    return body
  headers.delete('content-length')
  const origins = [...shownBy].join(' ').replaceAll('&', '&amp;').replaceAll('"', '&quot;')
  const tag = Buffer.from(
    `<script src="${PREVIEW_PAGE_SCRIPT_PATH}" data-podium="${origins}"></script>`,
  )
  let held = Buffer.alloc(0)
  let done = false
  const put = (controller: TransformStreamDefaultController<Uint8Array>, ended: boolean) => {
    // One character for each byte: the tags looked for are the same in every such encoding.
    const place = scriptPlace(held.toString('latin1'), ended)
    if (place === undefined && held.length < MAX_START_BYTES) return
    done = true
    if (place === undefined) controller.enqueue(held)
    else {
      if (place > 0) controller.enqueue(held.subarray(0, place))
      controller.enqueue(tag)
      if (place < held.length) controller.enqueue(held.subarray(place))
    }
    held = Buffer.alloc(0)
  }
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (done) return controller.enqueue(chunk)
        held = Buffer.concat([held, chunk])
        put(controller, false)
      },
      flush(controller) {
        if (!done && held.length > 0) put(controller, true)
      },
    }),
  )
}

export const pageScriptAnswer = (): Response =>
  new Response(PAGE_SCRIPT, {
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'no-store',
      'cross-origin-resource-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
    },
  })

/**
 * Plain browser JavaScript, as a string: this package knows no DOM. The browser suite runs it
 * (`tests/e2e/browser/live-preview.browser.e2e.ts`).
 */
export const PAGE_SCRIPT = String.raw`(() => {
'use strict'
const tag = document.currentScript
const shownBy = (tag.dataset.podium || '').split(' ')
tag.remove()
if (window.parent === window) return

const MAX = ${JSON.stringify(PREVIEW_PAGE_LIMITS)}
const MAX_SIDE = ${PREVIEW_PICTURE_MAX_SIDE}
const MAX_NODES = 1200
let picked = null

const cut = (value, max) => {
  const line = String(value == null ? '' : value).slice(0, max * 4).replace(/\s+/g, ' ').trim()
  return line.length > max ? line.slice(0, max - 1) + '…' : line
}

function elementAt(x, y) {
  let found = document.elementFromPoint(x, y)
  while (found && found.shadowRoot) {
    const inner = found.shadowRoot.elementFromPoint(x, y)
    if (!inner || inner === found) break
    found = inner
  }
  return found
}

const only = (root, selector, element) => {
  try {
    const all = root.querySelectorAll(selector)
    return all.length === 1 && all[0] === element
  } catch {
    return false
  }
}

function selectorIn(root, element) {
  const steps = []
  for (let at = element; at && at.nodeType === 1; at = at.parentElement) {
    const name = CSS.escape(at.localName)
    const test = at.getAttribute('data-testid')
    let step = name
    if (at.id && only(root, '#' + CSS.escape(at.id), at)) step = '#' + CSS.escape(at.id)
    else if (test) step = name + '[data-testid=' + JSON.stringify(test) + ']'
    else if (at.parentElement) {
      const same = [...at.parentElement.children].filter((each) => each.localName === at.localName)
      if (same.length > 1) step = name + ':nth-of-type(' + (same.indexOf(at) + 1) + ')'
    }
    steps.unshift(step)
    if (only(root, steps.join(' > '), element)) break
  }
  return steps.join(' > ')
}

function selectorOf(element) {
  const parts = []
  for (let at = element; at; ) {
    const root = at.getRootNode()
    parts.unshift(selectorIn(root, at))
    at = root.host
  }
  let steps = parts.join(' >>> ')
  // The end names the element; the start only says where it hangs.
  if (steps.length > MAX.selector) steps = '…' + steps.slice(1 - MAX.selector)
  return steps
}

// A field's value is never read: it may be a password.
const textOf = (element) =>
  cut(element.innerText, MAX.text) ||
  cut(
    element.getAttribute('aria-label') ||
      element.getAttribute('alt') ||
      element.getAttribute('placeholder') ||
      element.textContent,
    MAX.text,
  )

const file = (path, line) =>
  path ? cut(String(path).replace(/^.*?\/(?=(?:src|app|pages|components)\/)/, ''), 280) + (line ? ':' + line : '') : undefined

// Only what a development build says by itself.
function sourceOf(element) {
  try {
    for (let at = element; at; at = at.parentElement) {
      const svelte = at.__svelte_meta && at.__svelte_meta.loc
      if (svelte) return file(svelte.file, svelte.line)
      const vue = at.__vueParentComponent && at.__vueParentComponent.type.__file
      if (vue) return file(vue)
      const key = Object.keys(at).find((name) => name.startsWith('__reactFiber$'))
      for (let fiber = key && at[key], up = 0; fiber && up < 30; fiber = fiber.return, up++) {
        if (fiber._debugSource) return file(fiber._debugSource.fileName, fiber._debugSource.lineNumber)
        // React 19 keeps a stack instead. Its lines are those of the served file, so only the file counts.
        const stack = fiber._debugStack && String(fiber._debugStack.stack)
        const own =
          stack &&
          [...stack.matchAll(/https?:\/\/[^/\s)]+(\/[^\s?):]+\.(?:[jt]sx?|vue|svelte))/g)]
            .map((match) => match[1])
            .find((path) => !/node_modules|\/@|\/_next\/|\/\.vite\//.test(path))
        if (own) return file(own.slice(1))
      }
    }
  } catch {}
  return undefined
}

function described(element, whole) {
  const box = element.getBoundingClientRect()
  const answer = { x: box.x, y: box.y, width: box.width, height: box.height, selector: '', text: '', path: '' }
  if (!whole) return answer
  answer.selector = selectorOf(element)
  answer.text = textOf(element)
  answer.path = cut(location.pathname + location.search + location.hash, MAX.path)
  const source = sourceOf(element)
  if (source) answer.source = cut(source, MAX.source)
  return answer
}

function scrollFrom(x, y, dx, dy) {
  for (let at = elementAt(x, y); at; at = at.parentElement || (at.getRootNode().host ?? null)) {
    const style = getComputedStyle(at)
    const down = dy && at.scrollHeight > at.clientHeight && /auto|scroll/.test(style.overflowY)
    const across = dx && at.scrollWidth > at.clientWidth && /auto|scroll/.test(style.overflowX)
    if (!down && !across) continue
    const top = at.scrollTop
    const left = at.scrollLeft
    at.scrollBy({ left: dx, top: dy, behavior: 'instant' })
    if (at.scrollTop !== top || at.scrollLeft !== left) return
  }
  window.scrollBy({ left: dx, top: dy, behavior: 'instant' })
}

// --- The picture: the element drawn again from its own styles, because no page may read the
// pixels of a frame. Fonts, videos and pictures of other sites can be missing in it.

const loaded = new Map()
function asData(url) {
  if (/^data:/i.test(url)) return Promise.resolve(url)
  if (!loaded.has(url)) {
    if (loaded.size > 60) return Promise.resolve('')
    loaded.set(
      url,
      fetch(url, { signal: AbortSignal.timeout(2500) })
        .then((answer) => (answer.ok ? answer.blob() : Promise.reject()))
        .then(
          (blob) =>
            new Promise((done) => {
              if (blob.size > 3000000) return done('')
              const reader = new FileReader()
              reader.onload = () => done(reader.result)
              reader.onerror = () => done('')
              reader.readAsDataURL(blob)
            }),
        )
        .catch(() => ''),
    )
  }
  return loaded.get(url)
}
async function inlined(css) {
  for (const [whole, , url] of [...css.matchAll(/url\((["']?)(.*?)\1\)/g)])
    if (!url.startsWith('#')) css = css.replace(whole, 'url("' + (await asData(url)) + '")')
  return css
}

async function drawn(element) {
  const box = element.getBoundingClientRect()
  const width = Math.min(Math.ceil(box.width), MAX_SIDE)
  const height = Math.min(Math.ceil(box.height), MAX_SIDE)
  if (width < 1 || height < 1) return null

  // What each kind of element looks like without the page's styles, so only differences are kept.
  const clean = document.createElement('iframe')
  clean.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden'
  document.documentElement.append(clean)
  const plain = new Map()
  const plainOf = (node) => {
    const key = node.namespaceURI + node.localName
    if (!plain.has(key)) {
      const sample = clean.contentDocument.createElementNS(node.namespaceURI, node.localName)
      clean.contentDocument.body.append(sample)
      const style = clean.contentWindow.getComputedStyle(sample)
      const values = {}
      for (const name of style) values[name] = style.getPropertyValue(name)
      plain.set(key, values)
      sample.remove()
    }
    return plain.get(key)
  }
  let nodes = 0
  const waits = []
  const dress = (copy, style, base, above) => {
    let css = ''
    for (const name of style) {
      const value = style.getPropertyValue(name)
      if (/^(?:transition|animation|cursor|-webkit-user|user-select)/.test(name)) continue
      if (value !== base[name] || (above && above.getPropertyValue(name) !== base[name]))
        css += name + ':' + value + ';'
    }
    if (css.includes('url(')) waits.push(inlined(css).then((ready) => copy.setAttribute('style', ready)))
    else copy.setAttribute('style', css)
  }
  const copied = (node, above) => {
    if (node.nodeType === 3) return document.createTextNode(node.data.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd]/g, (c) => (/[\ud800-\udfff]/.test(c) ? c : '')))
    if (node.nodeType !== 1 || /^(?:script|noscript|template|link|meta|title)$/.test(node.localName)) return null
    if (++nodes > MAX_NODES) throw new Error('too big')
    const style = getComputedStyle(node)
    if (style.display === 'none' && node.localName !== 'style') return null
    const boxed = /^(?:iframe|video|audio|object|embed|canvas)$/.test(node.localName)
    const copy = boxed ? document.createElement('img') : node.cloneNode(false)
    for (const { name } of [...copy.attributes])
      if (/^on/i.test(name) || name === 'srcset' || name === 'loading' || !/^[A-Za-z_][\w.:-]*$/.test(name)) copy.removeAttribute(name)
    dress(copy, style, plainOf(copy), above)
    if (boxed) {
      let still = ''
      try {
        if (node.localName === 'canvas') still = node.toDataURL('image/png')
      } catch {}
      copy.setAttribute('src', still)
      return copy
    }
    if (node.localName === 'img') {
      copy.removeAttribute('src')
      waits.push(asData(node.currentSrc || node.src).then((data) => copy.setAttribute('src', data)))
      return copy
    }
    if (node.localName === 'input') {
      if (node.type === 'password') copy.setAttribute('value', node.value ? '••••••••' : '')
      else if (node.type !== 'file') copy.setAttribute('value', node.value)
      if (node.checked) copy.setAttribute('checked', '')
      else copy.removeAttribute('checked')
      return copy
    }
    if (node.localName === 'textarea') {
      copy.textContent = node.value
      return copy
    }
    const around = (which) => {
      const own = getComputedStyle(node, which)
      const says = /^"((?:[^"\\]|\\.)*)"$/.exec(own.content)
      if (!says) return
      const extra = document.createElement('span')
      dress(extra, own, plainOf(extra), style)
      extra.textContent = says[1].replace(/\\(.)/g, '$1')
      copy.append(extra)
    }
    around('::before')
    for (const child of (node.shadowRoot || node).childNodes) {
      const next = copied(child, style)
      if (next) copy.append(next)
    }
    around('::after')
    if (node.localName === 'select')
      for (const [index, option] of [...copy.querySelectorAll('option')].entries())
        option.toggleAttribute('selected', index === node.selectedIndex)
    return copy
  }
  let copy
  try {
    copy = copied(element, null)
  } finally {
    clean.remove()
  }
  if (!copy) return null
  await Promise.all(waits)
  const style = getComputedStyle(element)
  copy.style.margin = '0'
  copy.style.position = 'static'
  copy.style.transform = 'none'
  copy.style.boxSizing = 'border-box'
  // The size on the page is the outcome of these; a second time they would cut it.
  copy.style.minWidth = copy.style.minHeight = '0'
  copy.style.maxWidth = copy.style.maxHeight = 'none'
  copy.style.width = box.width + 'px'
  copy.style.height = box.height + 'px'
  if (style.display === 'inline') copy.style.display = 'inline-block'
  let behind = '#fff'
  for (let at = element; at; at = at.parentElement) {
    const color = getComputedStyle(at).backgroundColor
    if (!/^(?:transparent|rgba\(.*, 0\))$/.test(color)) {
      behind = color
      break
    }
  }
  const sheet = document.implementation.createHTMLDocument('')
  const holder = sheet.createElement('div')
  holder.setAttribute('style', 'width:' + width + 'px;height:' + height + 'px;overflow:hidden')
  holder.append(copy)
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
    '"><foreignObject width="100%" height="100%">' + new XMLSerializer().serializeToString(holder) +
    '</foreignObject></svg>'
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await image.decode()
  let scale = Math.min(window.devicePixelRatio || 1, 2, MAX_SIDE / width, MAX_SIDE / height)
  for (let tries = 0; tries < 4; tries++, scale /= 2) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.floor(width * scale))
    canvas.height = Math.max(1, Math.floor(height * scale))
    const paint = canvas.getContext('2d')
    paint.fillStyle = behind
    paint.fillRect(0, 0, canvas.width, canvas.height)
    paint.drawImage(image, 0, 0, canvas.width, canvas.height)
    const data = canvas.toDataURL('image/png')
    if (data.length <= MAX.picture) return data
  }
  return null
}

window.addEventListener('message', async (event) => {
  if (event.source !== window.parent || !shownBy.includes(event.origin)) return
  let asked
  try {
    asked = JSON.parse(event.data)
  } catch {
    return
  }
  if (!asked || asked.podium !== 'preview') return
  // The app's own listeners have no use for it.
  event.stopImmediatePropagation()
  const answer = { podium: 'preview', id: asked.id }
  if (asked.ask === 'scroll') scrollFrom(asked.x, asked.y, asked.dx, asked.dy)
  if (asked.ask === 'picture') answer.picture = picked ? await drawn(picked).catch(() => null) : null
  else {
    const found = elementAt(asked.x, asked.y)
    if (asked.ask === 'pick') picked = found
    answer.element = found ? described(found, asked.ask === 'pick') : null
  }
  // The desktop app's own address is none a target can name; the parent was checked above.
  window.parent.postMessage(JSON.stringify(answer), /^https?:/.test(event.origin) ? event.origin : '*')
})
})()
`
