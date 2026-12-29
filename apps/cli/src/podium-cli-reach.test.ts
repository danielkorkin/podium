/** Every command of the CLI says what it reaches (`PODIUM_COMMAND_REACH`): away mode decides by it. */
import { readFileSync } from 'node:fs'
import { PODIUM_COMMAND_REACH, podiumReach } from '@podium/model'
import { expect, it } from 'vitest'

const source = readFileSync(new URL('./cli.ts', import.meta.url), 'utf8')
const modes = /const SUBCOMMANDS: PodiumMode\[\] = \[([^\]]*)\]/.exec(source)?.[1] ?? ''
const commands = new Set(
  [...source.matchAll(/argv\[0\] === '([^']+)'/g), ...modes.matchAll(/'([^']+)'/g)].map(
    (match) => match[1] as string,
  ),
)

it('names every command the CLI has, and no other', () => {
  expect(commands.size).toBeGreaterThan(50)
  // Which are `work` is a decision: only what goes through the relay and changes nothing here.
  const named = Object.keys(PODIUM_COMMAND_REACH).filter((name) => !['--help', '-h'].includes(name))
  expect(named.sort()).toEqual([...commands].sort())
})

it('takes what it does not know, or an option that changes the machine, for the machine', () => {
  const reach = (line: string) => podiumReach(line.split(' ').filter(Boolean))
  expect(reach('')).toBe('machine')
  expect(reach('brand-new')).toBe('machine')
  expect(reach('constructor')).toBe('machine')
  expect(reach('doctor')).toBe('read')
  expect(reach('doctor --fix')).toBe('machine')
  expect(reach('issue show 1 --instance other')).toBe('machine')
  expect(reach('logs server -f')).toBe('read')
  expect(reach('logs export-crash')).toBe('machine')
  expect(reach('auth mint-session')).toBe('person')
  expect(reach('update-key trust x')).toBe('person')
  expect(['away on', 'away off', 'away policy plans=hold', 'away'].map(reach)).toEqual(
    Array(4).fill('person'),
  )
  expect(reach('away status')).toBe('read')
})
