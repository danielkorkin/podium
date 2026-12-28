export * from '../../../packages/client-core/src/react/index'

/** The Git panel over a machine played here (POD-17): `?scene=` picks the state it answers with. */
import { createCommands } from '@podium/client-core/commands'
import { asMachineId, asUserId } from '@podium/model'
import { checkpointRestoreStatus, commandStatusText } from '@podium/protocol/command-status'
import { observable, runInAction } from 'mobx'

const scene = new URLSearchParams(location.search).get('scene') ?? 'list'
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const id = (minutes: number) => `${Date.now() - minutes * 60_000}-0a1b2c3d`
const turn = (minutes: number, reason: string, more: object = {}) => ({
  id: id(minutes),
  at: ago(minutes),
  reason,
  sessionId: 's1',
  ...more,
})
const checkpoints = [
  turn(4, 'turn-end', { changed: 5 }),
  turn(19, 'turn-start', { changed: 1, approximate: true }),
  turn(42, 'turn-end', { changed: 12 }),
  turn(58, 'turn-start', { changed: 2 }),
  turn(95, 'turn-end', { changed: 3 }),
  turn(130, 'before-discard', { sessionId: undefined, changed: 1 }),
  turn(190, 'turn-end', { changed: 8 }),
  turn(240, 'turn-start'),
]
const files = [
  { path: 'src/cart/discount.ts', status: 'D' },
  { path: 'src/cart/discount.test.ts', status: 'D' },
  { path: 'src/cart/legacy-total.ts', status: 'A' },
  { path: 'src/cart/total.ts', status: 'M' },
  { path: 'src/checkout/summary.tsx', status: 'M' },
]
const PATCH = [
  'diff --git a/src/cart/total.ts b/src/cart/total.ts',
  '@@ -1,5 +1,4 @@',
  ' export function total(items: Item[]): number {',
  '-  const sum = items.reduce((all, item) => all + item.price, 0)',
  '-  return sum - discountOf(items)',
  '+  return items.reduce((all, item) => all + item.price, 0)',
  ' }',
  '',
].join('\n')
const STATUS =
  '## feature/cart...origin/feature/cart [ahead 2]\n M src/cart/total.ts\nM  src/checkout/summary.tsx\n?? src/cart/discount.ts\n?? src/cart/discount.test.ts\n'
const LOG = `abc1234\tabc1234ffff\t${ago(200)}\tAda\tShow the order total in the summary\n`

const answer = (kind: string, request: { op?: string; path?: string }): unknown => {
  if (kind === 'git.read') return { ok: true, output: request.op === 'statusProbe' ? STATUS : LOG }
  if (kind === 'checkpoint.list')
    return {
      checkpoints: scene === 'empty' ? [] : checkpoints,
      working: scene === 'working',
      merging: scene === 'merging',
      ...(scene === 'shared' ? { shared: 'main-checkout' } : {}),
    }
  return { files, total: files.length, ...(request.path ? { patch: PATCH } : {}) }
}

const effects = observable.map<string, object>({}, { deep: false })
const api = {
  machineQueries: {
    ask: {
      query: async (input: { kind: string; request: object }) => ({
        ok: true,
        answer: answer(input.kind, input.request),
      }),
    },
  },
  sync: {
    submit: {
      mutate: async ({ input }: { input: { id: string } }) => {
        const result = {
          files: files.map((file) => file.path),
          total: files.length,
          undo: id(0),
          kept: [{ path: 'fixtures/orders.sqlite', reason: 'not-saved' }],
          keptTotal: 1,
        }
        runInAction(() =>
          effects.set(input.id, {
            inFlight: false,
            unsuccessful: false,
            status: 'succeeded',
            result,
            statusText: commandStatusText(
              checkpointRestoreStatus as never,
              {
                kind: 'checkpoint.restore',
                status: 'succeeded',
                result,
              } as never,
            ),
          }),
        )
        return { outcome: 'applied', receipt: { feedId: 'f', epoch: 'e', seq: 1 }, replayed: false }
      },
    },
  },
}
const commands = createCommands({
  api,
  fileMachine: () => asMachineId('laptop'),
  machineName: () => 'laptop',
  userId: asUserId('person'),
  ui: {},
  outbox: {},
  notices: { error: () => {} },
} as never)
export const useCommands = () => commands
export const useCheckoutSignal = () => undefined

const session = { name: null, title: 'Add discounts to the cart' }
const pool = {
  tables: { effect: effects },
  model: (entity: string, key: string) => (entity === 'effect' ? effects.get(key) : session),
}
export const useWorklistPool = () => pool
