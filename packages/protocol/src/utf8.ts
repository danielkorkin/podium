/**
 * UTF-8 without the DOM or Node types: every runtime this package runs in has both classes, and its
 * typecheck declares neither, so shipped source cannot reach another global by accident.
 */
type Utf8CodecGlobals = {
  TextEncoder: new () => { encode(input: string): Uint8Array }
  TextDecoder: new (
    label?: string,
    options?: { fatal?: boolean },
  ) => {
    decode(input?: ArrayBufferView): string
  }
}
const utf8Codecs = globalThis as unknown as Utf8CodecGlobals
export const utf8Encoder = new utf8Codecs.TextEncoder()
/** Throws on bytes that are not UTF-8. */
export const utf8Decoder = new utf8Codecs.TextDecoder('utf-8', { fatal: true })
