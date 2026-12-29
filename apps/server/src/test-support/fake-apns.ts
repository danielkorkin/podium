/**
 * A FAKE APNs (POD-177): an HTTP/2 server on this machine that records what the sender sent and
 * answers as a test says. Without TLS, which the sender takes from its origin alone.
 */
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import {
  createServer,
  type IncomingHttpHeaders,
  type ServerHttp2Session,
  type ServerHttp2Stream,
} from 'node:http2'
import type { AddressInfo } from 'node:net'
import { ApnsClient, type ApnsClientOptions } from '../modules/apple-push/apns-client'

export interface FakePush {
  readonly token: string
  readonly headers: IncomingHttpHeaders
  // biome-ignore lint/suspicious/noExplicitAny: a test reads the payload it expects.
  readonly payload: any
}

export interface FakeAnswer {
  readonly status: number
  readonly body?: Record<string, unknown>
}

/** A signing key made for the test, in the .p8 form Apple gives. */
export function testApnsKey(): { key: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  }
}

/** The parts of a provider token whose signature `publicKey` made. */
export function readProviderToken(authorization: unknown, publicKey: string) {
  const [header = '', claims = '', signature = ''] = String(authorization)
    .replace(/^bearer /, '')
    .split('.')
  const parse = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString())
  return {
    header: parse(header),
    claims: parse(claims),
    valid: verify(
      'sha256',
      Buffer.from(`${header}.${claims}`),
      { key: createPublicKey(publicKey), dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    ),
  }
}

export async function startFakeApns() {
  const pushes: FakePush[] = []
  const sessions = new Set<ServerHttp2Session>()
  let connections = 0
  let answer: (push: FakePush) => FakeAnswer | 'silence' = () => ({ status: 200 })
  const server = createServer()
  server.on('session', (session) => {
    connections++
    sessions.add(session)
    session.on('close', () => sessions.delete(session))
    session.on('error', () => {})
  })
  server.on('stream', (stream: ServerHttp2Stream, headers) => {
    let text = ''
    stream.setEncoding('utf8')
    stream.on('error', () => {})
    stream.on('data', (chunk: string) => {
      text += chunk
    })
    stream.on('end', () => {
      const push: FakePush = {
        token: String(headers[':path']).replace('/3/device/', ''),
        headers,
        payload: JSON.parse(text),
      }
      pushes.push(push)
      const how = answer(push)
      if (how === 'silence') return
      stream.respond({ ':status': how.status, 'content-type': 'application/json' })
      stream.end(how.body ? JSON.stringify(how.body) : undefined)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const clients: ApnsClient[] = []
  return {
    pushes,
    connections: () => connections,
    answer: (how: typeof answer) => {
      answer = how
    },
    /** A sender that talks to this server for both of Apple's services. */
    client(options: Omit<ApnsClientOptions, 'origins'> = {}): ApnsClient {
      const client = new ApnsClient({
        ...options,
        origins: { sandbox: origin, production: origin },
      })
      clients.push(client)
      return client
    },
    async close(): Promise<void> {
      for (const client of clients) client.close()
      for (const session of sessions) session.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
export type FakeApns = Awaited<ReturnType<typeof startFakeApns>>
