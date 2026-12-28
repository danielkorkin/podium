import { createServer, type Server } from 'node:http'
import { type AddressInfo, connect, type Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppConnector, type PreviewPortPolicy } from './app-connection'

vi.mock('node:net', async (original) => {
  const net = await original<typeof import('node:net')>()
  return { ...net, connect: vi.fn(net.connect) }
})

const servers: Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise((closed) => server.close(closed))
  }
})

async function listen(host: string, port = 0): Promise<number> {
  const server = createServer((_request, response) => response.end('app'))
  servers.push(server)
  await new Promise<void>((ready) => server.listen(port, host, ready))
  return (server.address() as AddressInfo).port
}

const CHECKOUT = '/work/app'
const detected = { how: 'detected', checkout: CHECKOUT } as const
const typed = { how: 'typed' } as const
const free = async () => undefined
const held =
  (...addresses: ('127.0.0.1' | '::1')[]): NonNullable<PreviewPortPolicy['check']> =>
  async () => ({ state: 'found', port: { addresses } })

describe('the one way from a preview to a port (POD-25)', () => {
  it('nothing is dialled when the port check is not there, or when it fails', async () => {
    const port = await listen('127.0.0.1')
    const connections = vi.fn()
    servers[0]?.on('connection', connections)
    const broken = async () => {
      throw new Error('lsof failed')
    }
    const cases: [typeof typed | typeof detected, PreviewPortPolicy][] = [
      [typed, {}],
      [typed, { check: held('127.0.0.1') }],
      [typed, { refused: broken }],
      [detected, {}],
      [detected, { refused: free }],
      [detected, { check: broken }],
    ]
    for (const [chosen, policy] of cases)
      await expect(new AppConnector(port, chosen, policy).connect()).rejects.toMatchObject({
        code: 'port-refused',
      })
    expect(connections).not.toHaveBeenCalled()
  })

  it('says which systems have previews where the ports cannot be read', async () => {
    const throws = async () => {
      throw new Error('listening ports cannot be read on win32')
    }
    const policy = { supported: false, refused: throws, check: throws }
    for (const chosen of [typed, detected])
      await expect(new AppConnector(1, chosen, policy).allowed()).rejects.toMatchObject({
        code: 'port-refused',
        message: 'Live previews need a machine with macOS or Linux.',
      })
  })

  it.each([
    'podium',
    'agent',
    'debugger',
  ] as const)('a %s port is refused however it was chosen', async (reason) => {
    const port = await listen('127.0.0.1')
    const policy: PreviewPortPolicy = {
      refused: async () => reason,
      check: async () => ({ state: 'refused', reason }),
    }
    for (const chosen of [typed, detected])
      await expect(new AppConnector(port, chosen, policy).connect()).rejects.toMatchObject({
        code: 'port-refused',
      })
  })

  it('a detected port needs a proof of its owner; a typed one does not', async () => {
    const port = await listen('127.0.0.1')
    const unproven: PreviewPortPolicy[] = [
      { check: async () => ({ state: 'not-verified' }) },
      { check: held() },
      // Its checkout holds the port on the other address only: another program has this one.
      { check: held('::1') },
    ]
    for (const policy of unproven)
      await expect(
        new AppConnector(port, detected, policy, '127.0.0.1').connect(),
      ).rejects.toMatchObject({ code: 'port-refused' })
    const socket = await new AppConnector(port, typed, { refused: free }).connect()
    expect(socket.remoteAddress).toBe('127.0.0.1')
    socket.destroy()
  })

  it('asks again for every new connection, with the checkout and the port', async () => {
    const port = await listen('127.0.0.1')
    const refused = vi.fn<NonNullable<PreviewPortPolicy['refused']>>(free)
    const one = new AppConnector(port, typed, { refused })
    ;(await one.connect()).destroy()
    refused.mockResolvedValueOnce('podium')
    await expect(one.connect()).rejects.toMatchObject({ code: 'port-refused' })
    expect(refused.mock.calls).toEqual([[port], [port]])

    const check = vi.fn(held('127.0.0.1'))
    const other = new AppConnector(port, detected, { check })
    ;(await other.connect()).destroy()
    check.mockResolvedValueOnce({ state: 'not-verified' })
    await expect(other.connect()).rejects.toMatchObject({ code: 'port-refused' })
    expect(check.mock.calls).toEqual([
      [CHECKOUT, port],
      [CHECKOUT, port],
    ])
  })

  it('finds an app on either loopback address', async () => {
    const port = await listen('::1')
    const socket = await new AppConnector(port, typed, { refused: free }).connect()
    expect(socket.remoteAddress).toBe('::1')
    socket.destroy()
  })

  it('drops a connection that is not to this machine', async () => {
    const port = await listen('127.0.0.1')
    const real = vi.mocked(connect).getMockImplementation() as unknown as (
      options: object,
    ) => Socket
    let made: Socket | undefined
    vi.mocked(connect).mockImplementationOnce(((options: object) => {
      made = real(options)
      Object.defineProperty(made, 'remoteAddress', { value: '192.0.2.1' })
      return made
    }) as never)
    await expect(new AppConnector(port, typed, { refused: free }).connect()).rejects.toMatchObject({
      code: 'port-refused',
      message: 'The connection left this machine.',
    })
    expect(made?.destroyed).toBe(true)
  })

  it('says when nobody listens', async () => {
    const port = await listen('127.0.0.1')
    const server = servers.pop() as Server
    await new Promise((closed) => server.close(closed))
    await expect(new AppConnector(port, typed, { refused: free }).connect()).rejects.toMatchObject({
      code: 'app-unreachable',
    })
  })
})
