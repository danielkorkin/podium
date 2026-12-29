import type { ServerReadiness } from '@podium/model'
import { probeAuth } from './auth'
import { fetchServerReadiness } from './readiness'

/**
 * OPEN ON SAVED DATA, NOT ON A LOGO.
 *
 * Before the app opens, three questions go to the server: is it still the server this phone knows,
 * is it ready, and is this sign-in valid. The sign-in is only sent once the first is answered. On a
 * good connection all three are back before anybody notices. When they are not, the phone opens on
 * what it has saved, as it does with no network, and the answers are applied when they come.
 *
 * `ServerProfileGate` asks and waits; the readiness and sign-in gates take the answers from here
 * instead of asking a second time.
 */
export const SAVED_DATA_WAIT_MS = 400

/** How long a prepared answer may stand in for asking again. */
const FRESH_MS = 5_000

type AuthAnswer = Awaited<ReturnType<typeof probeAuth>>
interface Prepared<T> {
  readonly key: string
  readonly at: number
  readonly answer: Promise<T>
}

let readiness: Prepared<ServerReadiness> | null = null
let auth: Prepared<AuthAnswer> | null = null

const authKey = (origin: string, bearer: string | null, workspaceId: string | undefined) =>
  JSON.stringify([origin, bearer, workspaceId ?? null])

/** Ask both questions now, for the gates that need them next. True when both were answered. */
export async function askAhead(
  origin: string,
  bearer: string | null,
  workspaceId: string | undefined,
): Promise<boolean> {
  const at = Date.now()
  readiness = { key: origin, at, answer: fetchServerReadiness(origin) }
  auth = {
    key: authKey(origin, bearer, workspaceId),
    at,
    answer: probeAuth(origin, bearer, workspaceId),
  }
  const settled = await Promise.allSettled([readiness.answer, auth.answer])
  return settled.every(({ status }) => status === 'fulfilled')
}

/** Each answer is used once, by the caller it was asked for, and only while it is fresh. */
function take<T>(prepared: Prepared<T> | null, key: string): Promise<T> | null {
  return prepared && prepared.key === key && Date.now() - prepared.at < FRESH_MS
    ? prepared.answer
    : null
}

export function readinessAnswer(origin: string): Promise<ServerReadiness> {
  const answer = take(readiness, origin)
  readiness = null
  return answer ?? fetchServerReadiness(origin)
}

/**
 * Only a "yes" is taken from the early question. Whatever else the server said (signed out,
 * suspended, deleted, refused) is asked again now that the sign-in gate is there: it listens for
 * those while the request runs, and a deleted workspace's data is erased by what it hears.
 */
export async function authAnswer(
  origin: string,
  bearer: string | null,
  workspaceId: string | undefined,
): Promise<AuthAnswer> {
  const early = take(auth, authKey(origin, bearer, workspaceId))
  auth = null
  const answer = await early?.catch(() => null)
  return answer?.kind === 'ready' && answer.auth.kind !== 'failure'
    ? answer
    : probeAuth(origin, bearer, workspaceId)
}

/** The answer, or `late` when it takes longer than a person should look at a logo. */
export function orLate<T>(answer: Promise<T>, waitMs = SAVED_DATA_WAIT_MS): Promise<T | 'late'> {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), waitMs)
  })
  return Promise.race([answer, late]).finally(() => clearTimeout(timer))
}
