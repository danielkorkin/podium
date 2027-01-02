import { describe, expect, it } from 'vitest'
import { pickIdentity, resolveSigningIdentity } from './signing-identity'

const A = 'A'.repeat(40)
const B = 'B'.repeat(40)
const C = 'C'.repeat(40)
const listing = (...rows: [string, string][]) =>
  `${rows.map(([hash, name], i) => `  ${i + 1}) ${hash} "${name}"`).join('\n')}\n     ${rows.length} valid identities found\n`

describe('pickIdentity', () => {
  it('prefers Developer ID over Apple Development', () => {
    expect(
      pickIdentity(
        listing(
          [A, 'Apple Development: Dev (AAAAAAAAAA)'],
          [B, 'Developer ID Application: Dev (T)'],
        ),
      ),
    ).toBe(B)
  })

  it('makes the same choice whatever order the keychain lists', () => {
    const one: [string, string] = [C, 'Apple Development: One (AAAAAAAAAA)']
    const two: [string, string] = [A, 'Apple Development: Two (BBBBBBBBBB)']
    expect(pickIdentity(listing(one, two))).toBe(C)
    expect(pickIdentity(listing(two, one))).toBe(C)
  })

  it('ignores certificates that cannot sign a Mac app', () => {
    expect(pickIdentity(listing([A, 'Developer ID Installer: Dev (T)']))).toBeNull()
    expect(pickIdentity('     0 valid identities found\n')).toBeNull()
  })
})

describe('resolveSigningIdentity', () => {
  const list = () => listing([A, 'Apple Development: Dev (AAAAAAAAAA)'])

  it('uses the keychain only for a local build with nothing set', () => {
    expect(resolveSigningIdentity({}, list)).toBe(A)
    expect(resolveSigningIdentity({ APPLE_SIGNING_IDENTITY: '  ' }, list)).toBe(A)
    expect(resolveSigningIdentity({ CI: 'true' }, list)).toBe('-')
    expect(resolveSigningIdentity({}, () => '')).toBe('-')
  })

  it('lets APPLE_SIGNING_IDENTITY decide', () => {
    expect(resolveSigningIdentity({ APPLE_SIGNING_IDENTITY: '-' }, list)).toBe('-')
    expect(resolveSigningIdentity({ APPLE_SIGNING_IDENTITY: 'Named', CI: 'true' }, list)).toBe(
      'Named',
    )
  })
})
