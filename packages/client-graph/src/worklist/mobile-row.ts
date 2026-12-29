/** Mobile presentation facts. Copy, clock formatting, colours and local
 * navigation feedback remain in the existing native components. */

/** Where a phone row opens: its issue, or a session-only draft's session. */
export interface MobileNavigation {
  readonly kind: 'issue' | 'session'
  readonly id: string
}
