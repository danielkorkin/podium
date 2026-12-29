import { describe, expect, it } from 'vitest'
import { shellCommandIn } from './shell-command'

describe('shellCommandIn (POD-119)', () => {
  it.each([
    ['!ls', 'ls'],
    ['! git status ', 'git status'],
    ['!for f in *; do\n  echo $f\ndone', 'for f in *; do\n  echo $f\ndone'],
    ['! [ -f x ] && echo yes', '[ -f x ] && echo yes'],
  ])('%j runs %j', (text, command) => {
    expect(shellCommandIn(text)).toBe(command)
  })
  it.each([
    '',
    '!',
    '!  ',
    '![shot](a.png)',
    'run !ls',
    ' !ls',
    '/compact',
  ])('%j is a message', (text) => {
    expect(shellCommandIn(text)).toBeUndefined()
  })
})
