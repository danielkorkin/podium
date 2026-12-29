/**
 * APPLE PUSH (POD-177): what the server and the iPhone app agree on. The phone registers its push
 * tokens under its own sign-in (`POST /auth/push-device`); the server sends alerts and keeps one
 * "all work" Live Activity current for each member.
 */

import { z } from 'zod'

/** The name the phone's widget is created with (expo-widgets `createLiveActivity`). */
export const ALL_WORK_WIDGET = 'AllWork'

export const ALL_WORK_VERSION = 1

/** What the item that needs the person asks for. More will come, for tasks too: a reader takes one
 *  it does not know as `other`, which a server never sends. */
export const AllWorkNeedKind = z.enum([
  'question',
  'approval',
  'permission',
  'error',
  'offer',
  'other',
])
export type AllWorkNeedKind = z.infer<typeof AllWorkNeedKind>

/**
 * The content of the "all work" Live Activity: every session the member owns, in one card.
 * `title`, `text` and `ref` are null on a phone whose registration is private.
 *
 * A new field is added without a new version: a widget ignores what it does not know, and an app
 * reads a field that an older server may leave out as optional. `v` changes only when a field
 * that is here changes its meaning or goes.
 */
export const AllWorkProps = z.object({
  v: z.literal(ALL_WORK_VERSION),
  /** Which server profile the card belongs to: `syncBoundaryId` of `/auth/status`. */
  serverId: z.string(),
  working: z.number().int().nonnegative(),
  waiting: z.number().int().nonnegative(),
  /** The one that has waited longest. */
  needs: z
    .object({
      /** What to open: exactly one of the two is set, an agent or a task. Only agents so far. */
      sessionId: z.string().nullable(),
      issueId: z.string().nullable(),
      title: z.string().nullable(),
      kind: AllWorkNeedKind.catch('other'),
      /** What it asks, in one line: the alert's own words, or an offer's first line. */
      text: z.string().nullable(),
      /** When the wait began (ISO), for the system's timer; null when that is not known. */
      since: z.string().nullable(),
    })
    .nullable(),
  /**
   * The top-level task of the item in `needs`; when nothing needs the person, of the most recently
   * active working session. Null when that item or session has no task. Its leaf tasks are counted
   * once each: finished, waiting for the person, being worked on, and the rest of `total`.
   */
  top: z
    .object({
      issueId: z.string(),
      ref: z.string().nullable(),
      title: z.string().nullable(),
      done: z.number().int().nonnegative(),
      waiting: z.number().int().nonnegative(),
      working: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
    })
    .nullable(),
  updatedAt: z.string(),
})
export type AllWorkProps = z.infer<typeof AllWorkProps>

/** What an alert carries beside Apple's own part, so a tap opens the right screen. */
export const AppleAlertTarget = z.object({
  serverId: z.string(),
  sessionId: z.string().optional(),
  noticeId: z.string().optional(),
})
export type AppleAlertTarget = z.infer<typeof AppleAlertTarget>

/** Which of Apple's two services a build's tokens belong to. */
export const ApplePushEnvironment = z.enum(['sandbox', 'production'])
export type ApplePushEnvironment = z.infer<typeof ApplePushEnvironment>

/** Apple fixes no length for its tokens; they are hexadecimal. */
const PushToken = z
  .string()
  .max(1024)
  .regex(/^(?:[0-9a-fA-F]{2}){16,}$/, 'a push token is hexadecimal')
  .transform((token) => token.toLowerCase())

export const AppleBundleId = z
  .string()
  .max(155)
  .regex(/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/, 'a bundle ID looks like com.example.app')

/** `POST /auth/push-device`. A field left out is unchanged; null removes it. */
export const RegisterPushDeviceRequest = z
  .object({
    bundleId: AppleBundleId,
    environment: ApplePushEnvironment,
    /** Alerts. */
    deviceToken: PushToken.nullable().optional(),
    /** Starts a Live Activity from the server. Only the server the phone shows may hold it. */
    startToken: PushToken.nullable().optional(),
    /** The running "all work" activity; null when the phone shows none. */
    activity: z
      .object({
        id: z.string().min(1).max(128),
        token: PushToken,
        /** When it started, for Apple's 8 hour limit. Default: now. */
        startedAt: z.string().datetime().optional(),
      })
      .nullable()
      .optional(),
    /** Send no readable text to this phone: counts and kinds only. */
    private: z.boolean().optional(),
  })
  .strict()
export type RegisterPushDeviceRequest = z.infer<typeof RegisterPushDeviceRequest>

/** Why a registration was refused (409). */
export const PushDeviceRefusal = z.enum(['not-configured', 'wrong-bundle'])
export type PushDeviceRefusal = z.infer<typeof PushDeviceRefusal>

/** `applePush.status`: whether this server can push, and to which app. */
export type ApplePushStatus =
  | { readonly configured: false }
  | { readonly configured: true; readonly bundleId: string }

/** `applePush.settings`, for administrators. Never the key. */
export type ApplePushSettings =
  | { readonly configured: false; readonly available: boolean }
  | {
      readonly configured: true
      readonly available: true
      readonly bundleId: string
      readonly keyId: string
      readonly teamId: string
      readonly updatedAt: string
    }

/** `applePush.sendTest`: one answer per phone of the caller. */
export type ApplePushTestResult =
  | { readonly deviceName: string; readonly ok: true }
  | {
      readonly deviceName: string
      readonly ok: false
      /** Apple's reason, or ours when Apple did not answer. */
      readonly reason: string
      /** The reason in plain words. */
      readonly message: string
    }
