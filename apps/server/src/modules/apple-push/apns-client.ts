/**
 * THE CONNECTION TO APPLE (POD-177): HTTP/2 requests to the two APNs hosts, signed with the server
 * owner's key. It knows nothing of members, sessions or the database.
 *
 * NOTHING HERE LEAVES WITH A SECRET. An answer holds Apple's reason and never the key, the signed
 * token or a device token, so a caller may log it or show it.
 *
 * ONE CONNECTION PER HOST AND KEY, kept while it is used: Apple treats a connection per push as an
 * attack. A new key is a new connection, because Apple ties a connection to its first token's team.
 */
import { createHash, createPrivateKey, type KeyObject, randomUUID, sign } from 'node:crypto'
import { type ClientHttp2Session, type ClientHttp2Stream, connect } from 'node:http2'
import type { ApplePushEnvironment } from '@podium/model'
import {
  APNS_CONNECT_TIMEOUT_MS,
  APNS_IDLE_MS,
  APNS_REQUEST_TIMEOUT_MS,
  PROVIDER_TOKEN_MS,
} from './timing'

/** Apple's hosts. Constants: no setting and no member can name another. */
export const APNS_ORIGINS: Readonly<Record<ApplePushEnvironment, string>> = {
  sandbox: 'https://api.sandbox.push.apple.com',
  production: 'https://api.push.apple.com',
}

/** Apple refuses a larger payload. */
export const APNS_MAX_PAYLOAD_BYTES = 4_096

export interface ApnsCredentials {
  /** The text of the .p8 file. */
  readonly key: string
  readonly keyId: string
  readonly teamId: string
}

export interface ApnsPush {
  readonly environment: ApplePushEnvironment
  readonly token: string
  readonly topic: string
  readonly pushType: 'alert' | 'liveactivity'
  readonly priority: 5 | 10
  /** When Apple may stop trying, epoch milliseconds. */
  readonly expiresAt: number
  /** Pushes with the same id replace each other on the phone. At most 64 bytes. */
  readonly collapseId?: string
  readonly payload: Readonly<Record<string, unknown>>
}

export type ApnsAnswer =
  | { readonly ok: true }
  | {
      readonly ok: false
      /** Apple's reason, or `Unreachable`, `Timeout`, `PayloadTooLarge` from here. */
      readonly reason: string
      /** `dead`: the token is of no use any more. `later`: try again after a pause. */
      readonly kind: 'dead' | 'later' | 'refused'
      /** Since when the token is dead, epoch milliseconds, when Apple says so. */
      readonly deadAt?: number
      /** Apple may have taken the push although no answer came. */
      readonly maybeSent?: true
      readonly status?: number
    }

/** Is this the text of a key Apple can have issued: a P-256 private key? */
export function isApnsKey(text: string): boolean {
  try {
    const key = createPrivateKey(text)
    return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1'
  } catch {
    return false
  }
}

const base64url = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

/** The signed provider token, a JWT over ES256. */
export function providerToken(
  key: KeyObject,
  ids: Pick<ApnsCredentials, 'keyId' | 'teamId'>,
  now: number,
): string {
  const body = `${base64url({ alg: 'ES256', kid: ids.keyId })}.${base64url({
    iss: ids.teamId,
    iat: Math.floor(now / 1_000),
  })}`
  const signature = sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' })
  return `${body}.${signature.toString('base64url')}`
}

/** The refusals that say this token will never work again (Apple, "Handling notification responses"). */
const DEAD_TOKEN: ReadonlySet<string> = new Set(['BadDeviceToken', 'Unregistered', 'ExpiredToken'])
/** Our signed token is too old or unknown: sign again, once. */
const SIGN_AGAIN: ReadonlySet<string> = new Set(['ExpiredProviderToken'])

export function answerOf(status: number, body: string): ApnsAnswer {
  if (status === 200) return { ok: true }
  let reason = `HTTP ${status}`
  let timestamp: unknown
  try {
    const parsed = JSON.parse(body) as { reason?: unknown; timestamp?: unknown }
    // Apple's reasons are single words; anything else is not Apple's.
    if (typeof parsed.reason === 'string' && /^[A-Za-z]{1,64}$/.test(parsed.reason))
      reason = parsed.reason
    timestamp = parsed.timestamp
  } catch {}
  if (status === 410 || DEAD_TOKEN.has(reason)) {
    return {
      ok: false,
      status,
      reason,
      kind: 'dead',
      ...(typeof timestamp === 'number' ? { deadAt: timestamp } : {}),
    }
  }
  const later = status === 429 || status >= 500
  return { ok: false, status, reason, kind: later ? 'later' : 'refused' }
}

interface Signer {
  readonly key: KeyObject
  token: string
  signedAt: number
}

export interface ApnsClientOptions {
  /** Tests only: a fake APNs. */
  readonly origins?: Readonly<Record<ApplePushEnvironment, string>>
  readonly now?: () => number
  readonly requestTimeoutMs?: number
}

export class ApnsClient {
  private readonly origins: Readonly<Record<ApplePushEnvironment, string>>
  private readonly now: () => number
  private readonly signers = new Map<string, Signer>()
  private readonly connections = new Map<string, ClientHttp2Session>()

  constructor(private readonly options: ApnsClientOptions = {}) {
    this.origins = options.origins ?? APNS_ORIGINS
    this.now = options.now ?? Date.now
  }

  async send(push: ApnsPush, credentials: ApnsCredentials): Promise<ApnsAnswer> {
    const body = Buffer.from(JSON.stringify(push.payload))
    if (body.byteLength > APNS_MAX_PAYLOAD_BYTES)
      return { ok: false, reason: 'PayloadTooLarge', kind: 'refused' }
    const id = signerId(credentials)
    const first = await this.request(push, body, credentials, id)
    if (first.ok || !SIGN_AGAIN.has(first.reason)) return first
    const signer = this.signers.get(id)
    if (signer) signer.token = ''
    return await this.request(push, body, credentials, id)
  }

  /** Close every connection: a stop, and the end of a test. */
  close(): void {
    for (const connection of this.connections.values()) connection.close()
    this.connections.clear()
    this.signers.clear()
  }

  private signed(credentials: ApnsCredentials, id: string): string {
    const now = this.now()
    let signer = this.signers.get(id)
    if (signer === undefined) {
      // One key is in use at a time; a replaced one is not kept.
      this.signers.clear()
      signer = { key: createPrivateKey(credentials.key), token: '', signedAt: 0 }
      this.signers.set(id, signer)
    }
    const age = now - signer.signedAt
    if (signer.token === '' || age < 0 || age >= PROVIDER_TOKEN_MS) {
      signer.token = providerToken(signer.key, credentials, now)
      signer.signedAt = now
    }
    return signer.token
  }

  private connection(environment: ApplePushEnvironment, id: string): ClientHttp2Session {
    const name = `${environment} ${id}`
    const open = this.connections.get(name)
    if (open && !open.closed && !open.destroyed) return open
    for (const [other, stale] of this.connections) {
      if (other.endsWith(` ${id}`)) continue
      stale.close()
      this.connections.delete(other)
    }
    const session = connect(this.origins[environment])
    const forget = () => {
      if (this.connections.get(name) === session) this.connections.delete(name)
    }
    // Each request hears of its own failure; this only keeps the session's from being unhandled.
    session.on('error', forget)
    session.on('goaway', forget)
    session.on('close', forget)
    session.setTimeout(APNS_IDLE_MS, () => {
      forget()
      session.close()
    })
    // An idle connection does not keep the process alive.
    session.unref?.()
    this.connections.set(name, session)
    return session
  }

  private async request(
    push: ApnsPush,
    body: Buffer,
    credentials: ApnsCredentials,
    id: string,
  ): Promise<ApnsAnswer> {
    let session: ClientHttp2Session
    let authorization: string
    try {
      authorization = `bearer ${this.signed(credentials, id)}`
    } catch {
      // The cause would quote the key's own text.
      return { ok: false, reason: 'InvalidKey', kind: 'refused' }
    }
    try {
      session = this.connection(push.environment, id)
      if (session.connecting) await connected(session)
    } catch {
      this.connections.delete(`${push.environment} ${id}`)
      return { ok: false, reason: 'Unreachable', kind: 'later' }
    }
    return await new Promise<ApnsAnswer>((resolve) => {
      let stream: ClientHttp2Stream
      try {
        stream = session.request({
          ':method': 'POST',
          ':path': `/3/device/${push.token}`,
          authorization,
          'apns-id': randomUUID(),
          'apns-topic': push.topic,
          'apns-push-type': push.pushType,
          'apns-priority': String(push.priority),
          'apns-expiration': String(Math.floor(push.expiresAt / 1_000)),
          ...(push.collapseId ? { 'apns-collapse-id': push.collapseId } : {}),
          'content-type': 'application/json',
          'content-length': String(body.byteLength),
        })
      } catch {
        resolve({ ok: false, reason: 'Unreachable', kind: 'later' })
        return
      }
      let status = 0
      let text = ''
      const timer = setTimeout(() => {
        resolve({ ok: false, reason: 'Timeout', kind: 'later', maybeSent: true })
        // A connection that swallowed a request is not used again.
        session.destroy()
      }, this.options.requestTimeoutMs ?? APNS_REQUEST_TIMEOUT_MS)
      const finish = (answer: ApnsAnswer) => {
        clearTimeout(timer)
        resolve(answer)
      }
      stream.setEncoding('utf8')
      stream.on('response', (headers) => {
        status = Number(headers[':status'])
      })
      stream.on('data', (chunk: string) => {
        if (text.length < 4_096) text += chunk
      })
      stream.on('end', () => {
        if (status !== 0) finish(answerOf(status, text))
      })
      const lost = () =>
        finish(
          status !== 0
            ? answerOf(status, text)
            : { ok: false, reason: 'Unreachable', kind: 'later', maybeSent: true },
        )
      stream.on('error', lost)
      stream.on('close', lost)
      stream.end(body)
    })
  }
}

/** Names a key without holding it. */
function signerId({ key, keyId, teamId }: ApnsCredentials): string {
  return `${teamId}.${keyId}.${createHash('sha256').update(key).digest('base64url').slice(0, 16)}`
}

async function connected(session: ClientHttp2Session): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      session.destroy()
      reject(new Error('timeout'))
    }, APNS_CONNECT_TIMEOUT_MS)
    const done = (then: () => void) => () => {
      clearTimeout(timer)
      then()
    }
    session.once('connect', done(resolve))
    session.once(
      'error',
      done(() => reject(new Error('unreachable'))),
    )
    session.once(
      'close',
      done(() => reject(new Error('closed'))),
    )
  })
}

/** Apple's reason in words an administrator can act on. */
export function explainApnsReason(reason: string): string {
  switch (reason) {
    case 'InvalidProviderToken':
    case 'InvalidKey':
      return 'Apple rejected the key. Check the key ID and the team ID, and that the key is not revoked.'
    case 'ExpiredProviderToken':
      return "Apple says the signature is too old. Check that this server's clock is right."
    case 'BadEnvironmentKeyIdInToken':
      return "This key does not work for this kind of build. Apple's keys can be limited to development or to production."
    case 'BadDeviceToken':
      return 'Apple does not know this phone. Open Podium on the phone and try again.'
    case 'Unregistered':
    case 'ExpiredToken':
      return 'This phone no longer takes pushes. Open Podium on the phone and allow notifications.'
    case 'DeviceTokenNotForTopic':
    case 'TopicDisallowed':
    case 'BadTopic':
    case 'MissingTopic':
      return "The bundle ID does not match the phone's app, or the key's team may not push to it."
    case 'TooManyRequests':
    case 'TooManyProviderTokenUpdates':
      return 'Apple asks to wait. Try again in a few minutes.'
    case 'Unreachable':
      return 'Apple could not be reached. Check that this server can open connections to push.apple.com.'
    case 'Timeout':
      return 'Apple did not answer in time. Try again.'
    case 'InternalServerError':
    case 'ServiceUnavailable':
    case 'Shutdown':
      return 'Apple has a problem of its own. Try again later.'
    default:
      return `Apple refused the push: ${reason}.`
  }
}

/** The process's one client. It holds connections and a signed token, nothing of a workspace. */
export const apnsClient = new ApnsClient()
