import { describe, expect, it } from 'vitest'
import {
  decodePreviewFrame,
  encodePreviewFrame,
  PREVIEW_FRAME,
  PreviewConnectRequest,
  PreviewOpen,
  previewClose,
  previewEndToEndHeaders,
} from './preview'

describe('preview frames and shapes (POD-25)', () => {
  it('a frame survives the wire inside a larger buffer', () => {
    const frame = encodePreviewFrame(PREVIEW_FRAME.data, 70_000, new Uint8Array([1, 2, 3]))
    const padded = new Uint8Array(frame.byteLength + 4)
    padded.set(frame, 4)
    const decoded = decodePreviewFrame(padded.subarray(4))
    expect(decoded).toMatchObject({ type: PREVIEW_FRAME.data, stream: 70_000 })
    expect([...(decoded?.payload ?? [])]).toEqual([1, 2, 3])
  })

  it('only the two loopback addresses, and a port chosen one way or the other', () => {
    const ask = { ticket: 'a'.repeat(43), port: 5173, chosen: { how: 'typed' } }
    expect(PreviewConnectRequest.safeParse(ask).success).toBe(true)
    for (const address of ['127.0.0.1', '::1'])
      expect(PreviewConnectRequest.safeParse({ ...ask, address }).success).toBe(true)
    for (const address of ['0.0.0.0', 'localhost', '192.0.2.1', '127.0.0.2'])
      expect(PreviewConnectRequest.safeParse({ ...ask, address }).success).toBe(false)
    expect(PreviewConnectRequest.safeParse({ ...ask, chosen: undefined }).success).toBe(false)
    expect(PreviewConnectRequest.safeParse({ ...ask, chosen: { how: 'detected' } }).success).toBe(
      false,
    )
  })

  it('a stream names a path, never another host', () => {
    const open = { kind: 'http', method: 'GET', headers: [], body: false }
    expect(PreviewOpen.safeParse({ ...open, path: '/a?b=1' }).success).toBe(true)
    for (const path of ['http://192.0.2.1/', 'a', '/a b', '/a\r\nHost: x', ''])
      expect(PreviewOpen.safeParse({ ...open, path }).success).toBe(false)
  })

  it('takes any HTTP token as a method, but CONNECT', () => {
    const open = { kind: 'http', path: '/', headers: [], body: false }
    for (const method of ['GET', 'M-SEARCH', 'foo', 'FOO_BAR', "!#$%&'*+-.^_`|~9", 'CONNECTED'])
      expect(PreviewOpen.safeParse({ ...open, method }).success, method).toBe(true)
    for (const method of [
      '',
      'A B',
      'GET\r\n',
      'GET\n',
      'É',
      'CONNECT',
      'connect',
      'a'.repeat(257),
    ])
      expect(PreviewOpen.safeParse({ ...open, method }).success, method).toBe(false)
  })

  it('drops the headers of one connection, also those Connection names', () => {
    expect(
      previewEndToEndHeaders([
        ['Connection', 'close, X-Mine'],
        ['x-mine', '1'],
        ['Transfer-Encoding', 'chunked'],
        ['Set-Cookie', 'a=1'],
        ['Set-Cookie', 'b=2'],
      ]),
    ).toEqual([
      ['Set-Cookie', 'a=1'],
      ['Set-Cookie', 'b=2'],
    ])
  })

  it('closes with a code and a reason a socket may send', () => {
    expect(previewClose(1000, 'done')).toEqual({ code: 1000, reason: 'done' })
    expect(previewClose(4001)).toEqual({ code: 4001, reason: '' })
    expect(previewClose(1006)).toEqual({ code: 1001, reason: '' })
    for (const code of [undefined, 1004, 1005, 1016, 2999])
      expect(previewClose(code)).toEqual({ reason: '' })
    const { reason } = previewClose(1000, '€'.repeat(100))
    expect(reason).toBe('€'.repeat(41))
  })
})
