/**
 * THE CLIENT APP'S SOCKET UPGRADE, CHECKED ONCE FOR BOTH ITS SOCKETS (POD-7766).
 *
 * A client app opens two sockets: the request socket `/client` (terminals, presence, topics,
 * drafts, views) on a `machine` process, and the saved-data socket `/feed` on the Sync process.
 * Both are admitted by these checks, in this order, with these refusal bodies, so a client app
 * reads the same answer from either:
 *
 * 1. the wire version offered (`v`, `vmin`): 426 `Upgrade Required`, with the window it speaks;
 * 2. the `sync.http.v1` capability in the query: 426 `Upgrade Required: sync.http.v1`;
 * 3. the Origin (the policy every HTTP route uses, `request-origin.ts`): 403 `Forbidden`;
 * 4. the workspace binding (workspace-edge.ts): its refusal, or 404 `workspace_not_found`;
 * 5. readiness: 503 `server_not_ready`;
 * 6. the person and the member fence: their refusal, or 401 `Unauthorized`.
 *
 * The daemon links share steps 1, 3 and 4 (`ws-server.ts`).
 */

import type { ServerReadiness, UserId, UserRole, WorkspaceId } from '@podium/model'
import {
  CAP_SYNC_HTTP_V1,
  CLIENT_WIRE_VERSION,
  DAEMON_WIRE_VERSION,
  fencedMemberOf,
  MIN_ADMITTED_DAEMON_WIRE_VERSION,
  MIN_CLIENT_WIRE_VERSION,
  memberFenceRefuses,
  negotiateVersion,
  type PeerHelloRejected,
  WireVersionOffer,
} from '@podium/protocol'
import { type OriginPolicy, type OriginVerdict, OWN_ORIGIN_ONLY } from '../request-origin'
import type { ServerMode } from '../server-mode'

export interface WsClientPrincipal {
  userId: UserId
  userRole: UserRole
  /**
   * The device sign-in this socket was opened with, when there is one. Ending
   * that sign-in closes the socket at once through `revokeClientCredential`.
   */
  credentialId?: string
  /**
   * Is the socket still entitled to stay open? Asked on every client heartbeat,
   * with the role the connection holds NOW: a role change rescopes a live socket
   * (`applyAccessChange` of `live/gateway/client-mux.ts`), and the check holds it to that role, not to
   * the one it was admitted with. False or a rejection closes the socket, and so
   * does a check that has not answered within two heartbeats.
   */
  maintain?: (current: HeldRole) => Promise<boolean>
}

/** What a client connection holds now, for the heartbeat's check. */
export interface HeldRole {
  readonly role: UserRole
}

/** An upgrade that is refused with its own HTTP answer instead of the plain 401. */
export interface WsClientRefusal {
  refused: { status: 400 | 401 | 403 | 404; body: { error: string } }
}

/** The upgrade's workspace, or the edge's refusal (workspace-edge.ts). */
export type WsWorkspaceBinding =
  | {
      workspaceId: WorkspaceId
      /**
       * A machine link to a suspended or deleted workspace (POD-8491): nothing is loaded; the
       * socket proves the machine's key, then closes with this.
       */
      suspended?: { readonly code: number; readonly reason: string }
    }
  | {
      refused: {
        status: 400 | 401 | 403 | 404 | 410 | 429 | 503
        /** `reason`: the kind of a suspension, told to a member (POD-8491). */
        body: { error: string; reason?: string; message?: string }
        /** Seconds, sent as `Retry-After` (POD-8093). */
        retryAfter?: number
      }
    }

/** The wire window a socket path speaks. */
export interface WireSupport {
  readonly wire: number
  readonly min: number
}

/** The daemon links' window. */
export const DAEMON_WIRE_SUPPORT: WireSupport = {
  wire: DAEMON_WIRE_VERSION,
  min: MIN_ADMITTED_DAEMON_WIRE_VERSION,
}

/** Hosted requires the matching publication; self-hosted retains rolling wire-3 links. */
export function daemonWireSupportForMode(mode: ServerMode): WireSupport {
  return mode === 'hosted'
    ? { wire: DAEMON_WIRE_VERSION, min: DAEMON_WIRE_VERSION }
    : DAEMON_WIRE_SUPPORT
}

/** The client app's window (both its sockets speak it). */
export const CLIENT_WIRE_SUPPORT: WireSupport = {
  wire: CLIENT_WIRE_VERSION,
  min: MIN_CLIENT_WIRE_VERSION,
}

/**
 * The body of a wire-version 426: the window this server speaks, so an operator or a log reader
 * can see which apps it serves without a `/version` request (POD-7769). A browser socket cannot
 * read it; the app learns of the refusal from `/version` (`features/setup/version-guard.ts`).
 */
export function wireWindowRefusalBody(support: WireSupport): string {
  return `Upgrade Required: this server speaks wire ${support.min} to ${support.wire}`
}

/** Step 1: a wire version outside the window is 426; none offered passes. */
export function wireVersionRefusal(url: URL, support: WireSupport): Response | undefined {
  const rawVersion = url.searchParams.get('v') ?? url.searchParams.get('pv')
  if (rawVersion === null) return undefined
  const offered = {
    min: Number(url.searchParams.get('vmin') ?? rawVersion),
    max: Number(rawVersion),
  }
  if (WireVersionOffer.safeParse(offered).success && negotiateVersion(offered, support).ok) {
    return undefined
  }
  return new Response(wireWindowRefusalBody(support), { status: 426 })
}

/**
 * A client app BELOW the window (POD-7841): the rejection it is sent as its socket's only frame,
 * instead of the 426 a browser never sees. Undefined for every other offer, which step 1 judges.
 * `/client` only: a client app that old never opens `/feed`.
 */
export function outdatedClientRejection(url: URL): PeerHelloRejected | undefined {
  const rawVersion = url.searchParams.get('v') ?? url.searchParams.get('pv')
  if (rawVersion === null) return undefined
  const offered = {
    min: Number(url.searchParams.get('vmin') ?? rawVersion),
    max: Number(rawVersion),
  }
  if (!WireVersionOffer.safeParse(offered).success) return undefined
  if (offered.max >= CLIENT_WIRE_SUPPORT.min) return undefined
  const outcome = negotiateVersion(offered, CLIENT_WIRE_SUPPORT)
  return outcome.ok ? undefined : outcome.rejection
}

/** What the Origin check needs: the process's policy and who hears of a refusal. */
export interface OriginCheck {
  /** Default: this server's own origin and the desktop shell. */
  readonly originPolicy?: OriginPolicy
  readonly onOriginRefused?: (info: {
    origin: string | undefined
    host: string | undefined
    reason: Exclude<OriginVerdict, 'allowed' | 'no-origin'>
  }) => void
}

/** Step 3: an Origin that is not allowed is 403. No Origin is a native client or a daemon. */
export function originRefusal(request: Request, check: OriginCheck): Response | undefined {
  const verdict = (check.originPolicy ?? OWN_ORIGIN_ONLY)(request)
  if (verdict === 'allowed' || verdict === 'no-origin') return undefined
  check.onOriginRefused?.({
    origin: request.headers.get('origin') ?? undefined,
    host: request.headers.get('host') ?? undefined,
    reason: verdict,
  })
  return new Response('Forbidden', { status: 403, headers: { connection: 'close' } })
}

/** A JSON refusal that closes the connection. */
export function jsonRefusal(status: number, body: unknown, retryAfter?: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      connection: 'close',
      'content-type': 'application/json',
      ...(retryAfter === undefined ? {} : { 'retry-after': String(retryAfter) }),
    },
  })
}

/** Step 4: the binding's refusal, or 404 for a workspace this process does not serve. */
export async function bindingOf(
  request: Request,
  bind: (request: Request) => Promise<WsWorkspaceBinding>,
  serves: (workspaceId: WorkspaceId) => boolean | Promise<boolean>,
): Promise<
  | { workspaceId: WorkspaceId; suspended?: { readonly code: number; readonly reason: string } }
  | { refused: Response }
> {
  const binding = await bind(request)
  if ('refused' in binding) {
    return {
      refused: jsonRefusal(
        binding.refused.status,
        binding.refused.body,
        binding.refused.retryAfter,
      ),
    }
  }
  if (!(await serves(binding.workspaceId))) {
    return { refused: jsonRefusal(404, { error: 'workspace_not_found' }) }
  }
  return binding.suspended
    ? { workspaceId: binding.workspaceId, suspended: binding.suspended }
    : { workspaceId: binding.workspaceId }
}

export interface ClientUpgradeDeps extends OriginCheck {
  /** Step 4: the workspace edge's binding of the upgrade. */
  readonly bindWorkspace: (request: Request) => Promise<WsWorkspaceBinding>
  /** Step 4: whether this process serves the bound workspace. */
  readonly serves: (workspaceId: WorkspaceId) => boolean | Promise<boolean>
  /** Step 5: the bound workspace's readiness; a blocked data plane is 503. */
  readonly readiness?: (
    workspaceId: WorkspaceId,
  ) => ServerReadiness | undefined | Promise<ServerReadiness | undefined>
  /** Step 6: who the upgrade is, in the bound workspace. */
  readonly principalForClient?: (
    request: Request,
    workspaceId: WorkspaceId,
  ) =>
    | WsClientPrincipal
    | WsClientRefusal
    | undefined
    | Promise<WsClientPrincipal | WsClientRefusal | undefined>
  readonly authorizeClient?: (request: Request) => boolean
  readonly userForClient?: (request: Request) => UserId | undefined
  readonly roleForClient?: (request: Request) => UserRole | undefined
}

/** An admitted client app's upgrade: what its socket holds. */
export interface AdmittedClientUpgrade {
  readonly workspaceId: WorkspaceId
  readonly userId: UserId | undefined
  readonly userRole: UserRole | undefined
  readonly maintain?: WsClientPrincipal['maintain']
  readonly credentialId?: string
}

/** Steps 1 to 6 for a client app's socket, in order. */
export async function admitClientUpgrade(
  request: Request,
  url: URL,
  deps: ClientUpgradeDeps,
): Promise<{ admitted: AdmittedClientUpgrade } | { refused: Response }> {
  const version = wireVersionRefusal(url, CLIENT_WIRE_SUPPORT)
  if (version) return { refused: version }
  // Capabilities must be advertised before upgrade as well as in hello:
  // an HTTP 426 cannot be sent once the WebSocket has been accepted.
  if (!url.searchParams.getAll('cap').includes(CAP_SYNC_HTTP_V1)) {
    return { refused: new Response('Upgrade Required: sync.http.v1', { status: 426 }) }
  }
  const origin = originRefusal(request, deps)
  if (origin) return { refused: origin }
  const binding = await bindingOf(request, deps.bindWorkspace, deps.serves)
  if ('refused' in binding) return binding
  const { workspaceId } = binding
  const readiness = await deps.readiness?.(workspaceId)
  if (readiness?.dataPlane === 'blocked') {
    return { refused: jsonRefusal(503, { error: 'server_not_ready', readiness }) }
  }
  const answer = await deps.principalForClient?.(request, workspaceId)
  if (answer && 'refused' in answer) {
    return { refused: jsonRefusal(answer.refused.status, answer.refused.body) }
  }
  const userId = answer?.userId ?? deps.userForClient?.(request)
  const userRole = answer?.userRole ?? deps.roleForClient?.(request)
  if (
    (deps.principalForClient && answer === undefined) ||
    (deps.userForClient && userId === undefined) ||
    (deps.roleForClient && userRole === undefined) ||
    (deps.authorizeClient && !deps.authorizeClient(request)) ||
    // THE MEMBER FENCE (POD-6292, MU-12): a client opened for one member
    // never opens a socket with another member's cookie.
    memberFenceRefuses(fencedMemberOf(request), userId)
  ) {
    return {
      refused: new Response('Unauthorized', { status: 401, headers: { connection: 'close' } }),
    }
  }
  return {
    admitted: {
      workspaceId,
      userId,
      userRole,
      ...(answer?.maintain ? { maintain: answer.maintain } : {}),
      ...(answer?.credentialId ? { credentialId: answer.credentialId } : {}),
    },
  }
}
