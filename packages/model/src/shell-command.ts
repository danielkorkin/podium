/**
 * The command in a `!command` message (POD-119), or undefined for any other
 * text. One rule for the composer's hint and the driver that runs it. `![`
 * opens a Markdown image; the shell's own negated test has a space (`! [ … ]`).
 */
export function shellCommandIn(text: string): string | undefined {
  return /^!(?!\[)\s*(\S[\s\S]*)$/.exec(text)?.[1]?.trimEnd()
}
