/**
 * `bun:ffi`, declared for its one user, `windows.ts`: only the calls that file makes. Bun's full
 * type package would put a second global `Bun` into every program here (see `bun-jsc.d.ts` in
 * `@podium/runtime`).
 */
declare module 'bun:ffi' {
  export const FFIType: { readonly u32: 6; readonly i32: 5; readonly u64: 8; readonly ptr: 12 }
  type Pointer = number & { readonly __pointer: unique symbol }
  interface Values {
    5: number
    6: number
    8: bigint
    12: Pointer | null
  }
  type Kind = keyof Values
  interface Signature {
    readonly args: readonly Kind[]
    readonly returns: Kind
  }
  export function dlopen<const S extends Record<string, Signature>>(
    library: string,
    symbols: S,
  ): {
    readonly symbols: {
      readonly [K in keyof S]: (
        ...args: { -readonly [I in keyof S[K]['args']]: Values[S[K]['args'][I]] }
      ) => Values[S[K]['returns']]
    }
  }
  export function ptr(view: NodeJS.ArrayBufferView, byteOffset?: number): Pointer
}
