import { describe, expect, it } from 'vitest'
import { askedPlain, isPageLoad, scriptPlace, withPageScript } from './page-script'

const TAG =
  '<script src="/__podium/pick.js" data-podium="http://localhost:1 tauri://localhost"></script>'
const through = async (pieces: (string | Uint8Array)[], over: Record<string, string> = {}) => {
  const headers = new Headers({
    'content-type': 'text/html; charset=utf-8',
    'content-length': '5',
    ...over,
  })
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const piece of pieces)
        controller.enqueue(typeof piece === 'string' ? new TextEncoder().encode(piece) : piece)
      controller.close()
    },
  })
  const out = withPageScript(headers, body, ['http://localhost:1', 'tauri://localhost'])
  const bytes = await new Response(out).arrayBuffer()
  return { text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes), headers }
}

describe('the script in a page', () => {
  it.each([
    [
      '<!doctype html><html lang="en"><head><title>x</title>',
      '<!doctype html><html lang="en"><head>',
    ],
    [
      '<!DOCTYPE html>\n<!-- a > b --><html data-a="1>2">\n<HEAD\n>x',
      '<!DOCTYPE html>\n<!-- a > b --><html data-a="1>2">\n<HEAD\n>',
    ],
    ['<!doctype html><title>x</title><p>long enough', '<!doctype html>'],
    ['<!doctype html><header>no head</header>', '<!doctype html>'],
    ['<div>a piece of a page</div>', ''],
    ['\ufeff<!doctype html><p>marked', '\ufeff<!doctype html>'],
    ['hi', ''],
  ])('goes in front of the page’s own: %s', async (page, before) => {
    const expected = before + TAG + page.slice(before.length)
    expect((await through([page])).text).toBe(expected)
    // However the page is cut into pieces, letters of more than one byte included.
    const bytes = new TextEncoder().encode(`${page}é😀`)
    expect((await through([...bytes].map((byte) => Uint8Array.of(byte)))).text).toBe(
      `${expected}é😀`,
    )
  })

  it('takes away the length, and leaves alone what it cannot read', async () => {
    expect((await through(['<head>'])).headers.has('content-length')).toBe(false)
    for (const over of [
      { 'content-type': 'application/json' },
      { 'content-type': 'text/html; charset=utf-16le' },
      { 'content-encoding': 'gzip' },
    ] as Record<string, string>[]) {
      const { text, headers } = await through(['<head>'], over)
      expect(text).toBe('<head>')
      expect(headers.get('content-length')).toBe('5')
    }
  })

  it('gives up on a start that never ends, and changes nothing', async () => {
    const page = `<!--${'x'.repeat(40_000)}`
    expect((await through([page.slice(0, 20_000), page.slice(20_000)])).text).toBe(page)
    expect(scriptPlace('<html data-a="', false)).toBeUndefined()
    expect(scriptPlace('<html data-a="', true)).toBe(0)
  })

  it('cannot be broken out of by an address', async () => {
    const body = new Response('<head>').body as ReadableStream<Uint8Array>
    const out = withPageScript(new Headers({ 'content-type': 'text/html' }), body, ['a"><b>&'])
    expect(await new Response(out).text()).toContain('data-podium="a&quot;><b>&amp;"')
  })

  it('is for page loads only', () => {
    const asks = (headers: Record<string, string>, method = 'GET') =>
      isPageLoad(new Request('http://x/', { method, headers }))
    expect(asks({ 'sec-fetch-dest': 'iframe' })).toBe(true)
    expect(asks({ 'sec-fetch-dest': 'document' })).toBe(true)
    expect(asks({ accept: 'text/html,*/*' })).toBe(true)
    expect(asks({ 'sec-fetch-dest': 'empty', accept: 'text/html' })).toBe(false)
    expect(asks({ accept: '*/*' })).toBe(false)
    expect(asks({ 'sec-fetch-dest': 'iframe' }, 'POST')).toBe(false)
    expect(
      askedPlain([
        ['Accept-Encoding', 'gzip'],
        ['accept', 'text/html'],
      ]),
    ).toEqual([
      ['accept', 'text/html'],
      ['accept-encoding', 'identity'],
    ])
  })
})
