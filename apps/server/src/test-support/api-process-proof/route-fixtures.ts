/**
 * WHAT THE SURFACE RUN'S HTTP ROUTES NEED OF ITS DEPLOYMENT AND ITS DATABASE (POD-83).
 *
 * Some routes exist only where the deployment turns them on: the unsubscribe link (notice mail),
 * the import of a moved workspace (a plugin with import grants) and the cloud control plane's end
 * report (a callback token). {@link SURFACE_ROUTES_ENV} turns them on in every process of the
 * surface run, with a mail port that sends nothing and one grant that only ever waits.
 *
 * The cloud machine commands need more (POD-87): a configured control plane and a plan with cloud
 * machines. Nothing listens at that control plane's address: a command writes rows and schedules
 * a job, and the surface run runs no background worker.
 */
import { createHash } from 'node:crypto'
import {
  asMachineId,
  asSessionId,
  asUserId,
  IMAGE_PREVIEW_MEDIA_TYPE,
  type UserId,
} from '@podium/model'
import {
  CHAT_BODY_BYTES_HEADER,
  CHAT_BODY_MEDIA_TYPE_HEADER,
  CHAT_BODY_PREVIEW_HEADER,
  chatBodyUploadPath,
} from '@podium/protocol'
import { type GitConflictAnswer, MACHINE_UPLOAD_SHA256_HEADER } from '@podium/protocol/daemon'
import { type EncodedChatPack, encodeChatPack } from '@podium/runtime/chat-pack'
import type { ApiServices } from '../../api-services'
import { mintMachineUploadToken } from '../../modules/chat-history/upload-token'
import { CLOUD_CALLBACK_TOKEN_ENV } from '../../modules/cloud/operation-ended-route'
import { type NoticeMailPort, unsubscribeUrl } from '../../modules/notify/mail'
import type { ImportGrant, WorkspaceImportGrants } from '../../modules/workspace-import/grants'
import { grantHash } from '../../modules/workspace-import/service'
import type { PodiumPlugin } from '../../plugins'
import type { SessionStore } from '../../store'

/** Set to `1`: a Core test process serves the routes a deployment has to turn on. */
export const SURFACE_ROUTES_ENV = 'PODIUM_CORE_TEST_SURFACE_ROUTES'
export const SURFACE_CALLBACK_TOKEN = 'surface-fixture-cloud-callback-token'
export const SURFACE_IMPORT_TOKEN = 'surface-fixture-import-grant'

/** The environment of every process of the surface run. */
export const SURFACE_ROUTES_PROCESS_ENV: Readonly<Record<string, string>> = {
  [SURFACE_ROUTES_ENV]: '1',
  [CLOUD_CALLBACK_TOKEN_ENV]: SURFACE_CALLBACK_TOKEN,
  PODIUM_CLOUD_PROVIDER: 'hosted',
  PODIUM_CLOUD_API_URL: 'http://127.0.0.1:9',
  PODIUM_CLOUD_INTERNAL_TOKEN: 'surface-fixture-cloud-internal-token',
}

/** Contacts nobody. */
export const surfaceMail: NoticeMailPort = {
  apiOrigin: 'https://api.example.com',
  workspaceUrl: async () => 'https://podium.example.com',
  send: async () => {},
}

const grant: ImportGrant = {
  grantId: 'surface-fixture-grant',
  workspaceId: 'ws_surfacefixtureimport00000000',
  slug: 'surface-fixture-import',
  accountId: 'surface-fixture-account',
  expiresAt: Date.parse('2099-01-01T00:00:00.000Z'),
  state: 'waiting',
  packageDigest: null,
  moverMemberId: null,
  failure: null,
}
const unasked = async (): Promise<never> => {
  throw new Error('the surface run only reads the status of its import grant')
}
const workspaceImports: WorkspaceImportGrants = {
  byToken: async (hash) => (hash === grantHash(SURFACE_IMPORT_TOKEN) ? grant : undefined),
  byId: async (id) => (id === grant.grantId ? grant : undefined),
  bindPackage: unasked,
  refused: unasked,
  requestFinish: unasked,
  requestAbort: unasked,
  progress: unasked,
  open: unasked,
  failed: unasked,
  finished: unasked,
  aborted: unasked,
}
export const surfaceImportPlugin: PodiumPlugin = {
  name: 'surface-fixture-imports',
  register: () => {},
  workspaceImports,
  // Cloud machines, and no limit on members, machines or files.
  workspaceLimits: async () => ({
    cloudMachines: {
      perMember: 10,
      awakePerMember: 10,
      awakePerWorkspace: 10,
      sizes: ['small', 'medium', 'large'],
    },
  }),
}

/** A cloud machine one row makes for itself, in each world. */
export interface SurfaceCloudMachine {
  readonly machineId: string
  readonly runtimeRef: string
  /** The create operation it still waits for. Absent: its create ended. */
  readonly operationId?: string
  /** What its create, or a sleep after it, left: awake when absent. */
  readonly power?: 'awake' | 'asleep'
}

/** A cloud machine that waits for the end of its create operation. */
export const SURFACE_CLOUD_OPERATION = {
  machineId: 'api-proof-cloud-machine',
  runtimeRef: 'surface-fixture-runtime',
  operationId: 'surface-fixture-operation',
} as const satisfies SurfaceCloudMachine

/** The machine each power command acts on: one each, as a delete is final. */
export const SURFACE_POWER_MACHINES: Readonly<Record<string, SurfaceCloudMachine>> = {
  'cloud.sleep': {
    machineId: 'api-proof-cloud-sleep',
    runtimeRef: 'surface-fixture-runtime-sleep',
    power: 'awake',
  },
  'cloud.wake': {
    machineId: 'api-proof-cloud-wake',
    runtimeRef: 'surface-fixture-runtime-wake',
    power: 'asleep',
  },
  'cloud.delete': {
    machineId: 'api-proof-cloud-delete',
    runtimeRef: 'surface-fixture-runtime-delete',
    power: 'awake',
  },
}

/** A rebase that stopped on a conflict, and the agent on its task (`issues.resolveConflict`). */
export const SURFACE_CONFLICT = {
  recordId: 'eff-api-proof-conflict',
  sessionId: 'sess-api-proof-conflict-87',
  branch: 'issue/api-proof-conflict',
  worktreePath: '/srv/repo/.worktrees/api-proof-conflict',
} as const

/** What the simulated machine says of that worktree (`git.conflict`). */
export const SURFACE_CONFLICT_ANSWER: GitConflictAnswer = {
  rebase: {
    branch: SURFACE_CONFLICT.branch,
    from: 'a'.repeat(40),
    onto: 'b'.repeat(40),
    startedAt: Date.parse('2026-12-01T00:00:00.000Z'),
  },
  facts: {
    files: ['src/surface.ts'],
    fileCount: 1,
    ours: [{ sha: 'a'.repeat(40), subject: 'Surface change of the task' }],
    oursCount: 1,
    theirs: [{ sha: 'b'.repeat(40), subject: 'Surface change of the parent' }],
    theirsCount: 1,
  },
}

/** The session whose bodies and history the machine uploads. */
export const SURFACE_UPLOAD_SESSION_ID = 'sess-api-proof-upload-83'

export const sha256Of = (bytes: string | Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex')

/** The bodies' bytes are text, so that an answer shows them; the route checks no image. */
export const SURFACE_BODIES = {
  /** Stored before the copy, for the reads. */
  preview: { text: 'API process proof preview body\n', mediaType: IMAGE_PREVIEW_MEDIA_TYPE },
  image: { text: 'API process proof image body\n', mediaType: 'image/png' },
  /** Uploaded by the row of the upload route. */
  uploaded: { text: 'API process proof uploaded body\n', mediaType: 'text/plain' },
} as const

/** The headers of a one-part body's upload, the token apart. */
export function bodyUploadHeaders(
  body: { readonly text: string; readonly mediaType: string },
  preview?: { readonly text: string },
): Record<string, string> {
  return {
    [MACHINE_UPLOAD_SHA256_HEADER]: sha256Of(body.text),
    [CHAT_BODY_BYTES_HEADER]: String(Buffer.byteLength(body.text)),
    [CHAT_BODY_MEDIA_TYPE_HEADER]: body.mediaType,
    ...(preview ? { [CHAT_BODY_PREVIEW_HEADER]: sha256Of(preview.text) } : {}),
  }
}

/** One history pack below a session that has no stored item. */
export async function surfaceHistoryPack(): Promise<EncodedChatPack> {
  const item = {
    id: 'api-proof-history-item',
    cursor: 'c:0',
    role: 'assistant',
    text: 'API process proof history',
  }
  return await encodeChatPack([{ seq: 0, rev: 0, key: item.id, body: JSON.stringify(item) }])
}

/** A daemon's upload token, as its machine process mints one over the link. */
export async function surfaceUploadToken(store: SessionStore, machineId: string): Promise<string> {
  const key = await store.secrets.machineUploadTokenKey()
  return mintMachineUploadToken(
    key,
    { workspaceId: store.workspaceId, machineId: asMachineId(machineId) },
    Date.now(),
  ).token
}

/** Store the bodies the read rows name, through the upload route itself. */
export async function uploadSurfaceBodies(
  route: { readonly httpUrl: string; readonly clientHeaders: Readonly<Record<string, string>> },
  token: string,
): Promise<void> {
  const { preview, image } = SURFACE_BODIES
  // The preview first: the image's row names it.
  for (const [body, linked] of [[preview], [image, preview]] as const) {
    const path = chatBodyUploadPath(SURFACE_UPLOAD_SESSION_ID, sha256Of(body.text), 0)
    const response = await fetch(`${route.httpUrl}${path}`, {
      method: 'PUT',
      headers: {
        ...route.clientHeaders,
        ...bodyUploadHeaders(body, linked),
        authorization: `Bearer ${token}`,
      },
      body: body.text,
      signal: AbortSignal.timeout(20_000),
    })
    const answer = await response.text()
    if (response.status !== 200 || !answer.includes('"stored"'))
      throw new Error(`surface body upload: ${response.status} ${answer}`)
  }
}

async function surfacePerson(store: SessionStore): Promise<UserId> {
  const owner = (await store.sessions.getSession(asSessionId(SURFACE_UPLOAD_SESSION_ID)))
    ?.ownerUserId
  if (!owner) throw new Error('the surface upload session has no owner')
  return asUserId(owner)
}

/** The path and signed query of an unsubscribe link of the upload session's person. */
export async function surfaceUnsubscribePath(store: SessionStore): Promise<string> {
  const user = await surfacePerson(store)
  const url = new URL(await unsubscribeUrl(store, surfaceMail.apiOrigin, user, 'mention'))
  return `${url.pathname}${url.search}`
}

/**
 * A cloud machine for one row. Made by that row alone, in each world: it never links, and
 * `quota.refresh` refuses while any managed machine is offline.
 */
export async function seedCloudMachine(
  store: SessionStore,
  services: ApiServices,
  machine: SurfaceCloudMachine,
): Promise<void> {
  const user = await surfacePerson(store)
  const machineId = asMachineId(machine.machineId)
  await services.issues.reports.store.serverWriter.commit({
    write: async () => {
      await store.machines.enrollMachine({
        id: machineId,
        name: 'surface cloud machine',
        hostname: '',
        tokenHash: '',
        credentialKind: 'pending',
        ownerUserId: user,
        podiumManaged: true,
        assignment: { server: false, agentExecution: true },
        assignmentEvidence: { version: 1, source: 'cloud-create', requestId: machineId },
      })
      const at = new Date().toISOString()
      await store.cloudMachines.insert({
        machineId,
        madeForIssueId: null,
        purpose: 'machine',
        provider: null,
        size: 'small',
        createdByUserId: user,
        createdAt: at,
      })
      await store.cloudMachines.setRuntimeRef(machineId, machine.runtimeRef)
      if (machine.operationId !== undefined) {
        await store.cloudMachines.setOperation(machineId, 1, {
          ref: machine.operationId,
          kind: 'create',
        })
        return
      }
      const power = machine.power ?? 'awake'
      if (power === 'asleep') await store.cloudMachines.setDesired(machineId, 'asleep', 1)
      await store.cloudMachines.observe(machineId, {
        powerObserved: power,
        observedAt: at,
        failureCode: null,
        failureReason: null,
      })
    },
  })
}
