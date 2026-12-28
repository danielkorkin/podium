// @vitest-environment jsdom
// The sanitizer drops whole elements on happy-dom.
import { expect, it } from 'vitest'
import { renderGitHubMarkdown } from './github-markdown'

const html = (text: string): HTMLElement => {
  const host = document.createElement('div')
  host.innerHTML = renderGitHubMarkdown(text)
  return host
}

it('never loads a remote image: it becomes a link', () => {
  const host = html(
    '![A chart](https://images.example.com/a.png) <img src="https://images.example.com/b.png">',
  )
  expect(host.querySelector('img')).toBeNull()
  expect(
    [...host.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]),
  ).toEqual([
    ['Image: A chart', 'https://images.example.com/a.png'],
    ['Image', 'https://images.example.com/b.png'],
  ])
})

it('opens web links in a new tab and no others', () => {
  const host = html(
    '[a](https://example.com) [b](javascript:alert(1)) [c](/settings) [d](file:///x)',
  )
  const links = [...host.querySelectorAll('a')].filter((a) => a.hasAttribute('href'))
  expect(links).toHaveLength(1)
  expect(links[0]?.getAttribute('target')).toBe('_blank')
  expect(links[0]?.getAttribute('rel')).toContain('noopener')
  expect(host.textContent).toContain('d')
})

it('drops markup that could act or dress as the app', () => {
  const host = html(
    '<p class="app-sheet" id="root" style="position:fixed" onclick="x()">Hi</p>\n\n<video src="https://example.com/v"></video>',
  )
  const paragraph = host.querySelector('p')
  expect(paragraph?.textContent).toBe('Hi')
  expect(paragraph?.attributes).toHaveLength(0)
  expect(host.querySelector('video')).toBeNull()
  expect(html('<script>x()</script>').innerHTML).not.toContain('<script')
  expect(html('<iframe srcdoc="x"></iframe>').innerHTML).not.toContain('<iframe')
})

it('keeps what a task list says', () => {
  const host = html('- [x] done\n- [ ] open')
  expect(
    [...host.querySelectorAll('li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim()),
  ).toEqual(['☑ done', '☐ open'])
})
