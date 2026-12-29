#!/usr/bin/env bun
/**
 * App Store Connect side of the iOS TestFlight workflow (.github/workflows/ios-testflight.yml).
 *
 *   bun scripts/ios-release.ts check                     app record, bundle ID, signing profiles, Founders group, next build number
 *   bun scripts/ios-release.ts stamp <build> [version]   write the build number (and version) into app.json
 *   bun scripts/ios-release.ts targets                   the signed targets: name, bundle ID and profile name, tab-separated
 *   bun scripts/ios-release.ts profile <target> <file>   download the target's App Store profile into <file>; prints its UUID
 *   bun scripts/ios-release.ts await <build>             wait until Apple has processed <build>, then report its TestFlight groups
 *
 * The API key only reads, except Apple's own processing of an upload. With GITHUB_ENV set, `check`
 * exports PODIUM_IOS_BUILD_NUMBER for the later steps; reports go to the job summary.
 *
 * Credentials: APPLE_API_KEY (key ID), APPLE_API_ISSUER, and APPLE_API_KEY_PATH (the .p8 file).
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { iosIdentity, WIDGET_TARGET } from '../release/ios-identity.js'

const appJsonPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'app.json')
const api = 'https://api.appstoreconnect.apple.com'

interface SignedTarget {
  target: string
  bundleId: string
  /** The App Store provisioning profile CI signs with. It must contain the Apple Distribution certificate in APPLE_CERTIFICATE. */
  profile: string
}

/** The Xcode targets that need a provisioning profile: the app and its widget extension. */
export function signedTargets(ios: AppJson['expo']['ios'], env = process.env): SignedTarget[] {
  const { bundleId, widgetBundleId } = iosIdentity(ios, env)
  return [
    { target: 'Podium', bundleId, profile: 'Podium App Store' },
    { target: WIDGET_TARGET, bundleId: widgetBundleId, profile: 'Podium Widgets App Store' },
  ]
}

/** The internal TestFlight group that receives every build. */
export const TESTFLIGHT_GROUP = 'Founders'

interface AppJson {
  expo: {
    version: string
    ios: { bundleIdentifier: string; appleTeamId: string; buildNumber: string }
  }
}

/** The build number to upload next: one above both app.json's floor and every build Apple has. */
export function nextBuildNumber(floor: string, uploaded: readonly string[]): number {
  let highest = leadingInteger(floor)
  for (const version of uploaded) highest = Math.max(highest, leadingInteger(version))
  return highest + 1
}

function leadingInteger(version: string): number {
  const match = /^(\d+)/.exec(version.trim())
  return match ? Number(match[1]) : 0
}

/** Sets CFBundleVersion and, when given, CFBundleShortVersionString in app.json text. */
export function stampAppJson(text: string, build: string, version?: string): string {
  if (!/^[1-9]\d{0,8}$/.test(build))
    throw new Error(`Build number must be a positive integer, got "${build}"`)
  if (version !== undefined && !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`Marketing version must be X.Y.Z, got "${version}"`)
  }
  const config = JSON.parse(text) as AppJson
  config.expo.ios.buildNumber = build
  if (version) config.expo.version = version
  return `${JSON.stringify(config, null, 2)}\n`
}

function base64url(bytes: Uint8Array | string): string {
  return Buffer.from(bytes).toString('base64url')
}

function pemToPkcs8(pem: string): Uint8Array {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '')
  if (!body) throw new Error('APPLE_API_KEY_PATH does not hold a PEM private key')
  return Buffer.from(body, 'base64')
}

/** An ES256 App Store Connect token, valid for ten minutes. */
export async function apiToken(
  key: CryptoKey,
  keyId: string,
  issuer: string,
  now = Math.floor(Date.now() / 1000),
): Promise<string> {
  const header = base64url(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }))
  const claims = base64url(
    JSON.stringify({ iss: issuer, iat: now, exp: now + 600, aud: 'appstoreconnect-v1' }),
  )
  const unsigned = `${header}.${claims}`
  // WebCrypto's ECDSA output is already the raw r||s form JWT wants.
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(unsigned),
  )
  return `${unsigned}.${base64url(new Uint8Array(signature))}`
}

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing ${name}. Configure the repository's Apple secrets.`)
  return value
}

// biome-ignore lint/suspicious/noExplicitAny: App Store Connect JSON:API documents
type Doc = { data: any; included?: any[] }

async function client() {
  const keyId = required('APPLE_API_KEY')
  const issuer = required('APPLE_API_ISSUER')
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8(readFileSync(required('APPLE_API_KEY_PATH'), 'utf8')),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  )
  return async function get(path: string): Promise<Doc> {
    const response = await fetch(`${api}${path}`, {
      headers: { authorization: `Bearer ${await apiToken(key, keyId, issuer)}` },
      signal: AbortSignal.timeout(45_000),
    })
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as {
        errors?: Array<{ code?: string; title?: string; detail?: string }>
      }
      const detail = (body.errors ?? [])
        .map((e) => [e.code, e.detail ?? e.title].filter(Boolean).join(': '))
        .join('; ')
        .slice(0, 600)
      throw new Error(
        `App Store Connect GET ${path.split('?')[0]} returned HTTP ${response.status}. ${detail}`,
      )
    }
    return (await response.json()) as Doc
  }
}

function summary(title: string, lines: string[]): void {
  const text = lines.join('\n')
  console.log(text)
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${title}\n\n\`\`\`\n${text}\n\`\`\`\n\n`)
  }
}

function appConfig(): AppJson {
  return JSON.parse(readFileSync(appJsonPath, 'utf8')) as AppJson
}

async function findApp(get: Awaited<ReturnType<typeof client>>, bundleId: string) {
  const apps = await get(`/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId)}`)
  // biome-ignore lint/suspicious/noExplicitAny: JSON:API record
  return (apps.data as any[]).find((record) => record.attributes.bundleId === bundleId)
}

/** The target's active profile, or a sentence saying what is wrong with it. */
async function findProfile(
  get: Awaited<ReturnType<typeof client>>,
  { profile: name, bundleId }: SignedTarget,
) {
  const profiles = await get(
    `/v1/profiles?filter[name]=${encodeURIComponent(name)}&filter[profileType]=IOS_APP_STORE&include=bundleId,certificates`,
  )
  // biome-ignore lint/suspicious/noExplicitAny: JSON:API record
  const record = (profiles.data as any[]).find((item) => item.attributes.name === name)
  if (!record) return { problem: `The App Store profile "${name}" is missing.` }
  if (record.attributes.profileState !== 'ACTIVE')
    return { problem: `The App Store profile "${name}" is ${record.attributes.profileState}.` }
  const owner = profiles.included?.find(
    (item) => item.type === 'bundleIds' && item.id === record.relationships?.bundleId?.data?.id,
  )?.attributes.identifier
  if (owner && owner !== bundleId)
    return { problem: `The App Store profile "${name}" is for ${owner}, not ${bundleId}.` }
  return { record }
}

async function check(): Promise<void> {
  const config = appConfig()
  const targets = signedTargets(config.expo.ios)
  const bundleId = targets[0]!.bundleId
  const get = await client()
  const app = await findApp(get, bundleId)
  const profiles = await Promise.all(targets.map((target) => findProfile(get, target)))
  let uploaded: string[] = []
  let group = 'MISSING'
  if (app) {
    const builds = await get(
      `/v1/builds?filter[app]=${app.id}&sort=-uploadedDate&fields[builds]=version&limit=200`,
    )
    // biome-ignore lint/suspicious/noExplicitAny: JSON:API record
    uploaded = (builds.data as any[]).map((record) => record.attributes.version)
    const groups = await get(
      `/v1/betaGroups?filter[app]=${app.id}&filter[name]=${encodeURIComponent(TESTFLIGHT_GROUP)}`,
    )
    // biome-ignore lint/suspicious/noExplicitAny: JSON:API record
    const found = (groups.data as any[]).find(
      (record) => record.attributes.name === TESTFLIGHT_GROUP,
    )
    if (found) {
      const testers = await get(`/v1/betaGroups/${found.id}/betaTesters?limit=200`)
      group =
        `internal=${found.attributes.isInternalGroup}, automatic distribution=${found.attributes.hasAccessToAllBuilds}, ` +
        `testers=${testers.data.length}`
    }
  }
  const next = nextBuildNumber(config.expo.ios.buildNumber, uploaded)
  summary('App Store Connect preflight', [
    `Bundle identifier: ${bundleId}`,
    `App Store Connect app record: ${app ? `${app.attributes.name} (${app.id})` : 'MISSING'}`,
    ...profiles.map(({ record, problem }, index) =>
      record
        ? `Signing profile "${targets[index]!.profile}" for ${targets[index]!.bundleId}: ACTIVE, expires ${record.attributes.expirationDate?.slice(0, 10)}`
        : `Signing profile: ${problem}`,
    ),
    `TestFlight group "${TESTFLIGHT_GROUP}": ${group}`,
    `Next build number: ${next}`,
  ])
  if (process.env.GITHUB_ENV)
    appendFileSync(process.env.GITHUB_ENV, `PODIUM_IOS_BUILD_NUMBER=${next}\n`)
  if (!app) throw new Error(`No App Store Connect app record for ${bundleId}.`)
  const problems = profiles.flatMap(({ problem }) => problem ?? [])
  if (problems.length)
    throw new Error(
      `${problems.join(' ')} A team admin must create it again; see docs/mobile-ios-release.md.`,
    )
}

async function profile(name: string, file: string): Promise<void> {
  const target = signedTargets(appConfig().expo.ios).find((item) => item.target === name)
  if (!target) throw new Error(`No signed target named "${name}".`)
  const { record, problem } = await findProfile(await client(), target)
  if (!record) throw new Error(problem)
  writeFileSync(file, Buffer.from(record.attributes.profileContent, 'base64'))
  console.log(record.attributes.uuid)
}

async function awaitBuild(build: string): Promise<void> {
  const { bundleId } = iosIdentity(appConfig().expo.ios)
  const get = await client()
  const app = await findApp(get, bundleId)
  if (!app) throw new Error(`No App Store Connect app record for ${bundleId}.`)
  const deadline = Date.now() + 45 * 60_000
  let validSince: number | undefined
  for (;;) {
    const builds = await get(
      `/v1/builds?filter[app]=${app.id}&filter[version]=${encodeURIComponent(build)}&include=betaGroups`,
    )
    const record = builds.data[0]
    const state = record?.attributes.processingState ?? 'NOT YET VISIBLE'
    console.log(`${new Date().toISOString()} build ${build}: ${state}`)
    if (state === 'VALID') {
      // biome-ignore lint/suspicious/noExplicitAny: JSON:API record
      const groups = (builds.included ?? [])
        .filter((x: any) => x.type === 'betaGroups')
        .map((x: any) => x.attributes.name)
      // Automatic distribution adds the build to the group a minute or two after processing.
      validSince ??= Date.now()
      if (groups.includes(TESTFLIGHT_GROUP) || Date.now() - validSince > 15 * 60_000) {
        summary('TestFlight', [
          `Build ${build} processed by Apple (VALID).`,
          `TestFlight groups: ${groups.length ? groups.join(', ') : 'none'}`,
        ])
        if (!groups.includes(TESTFLIGHT_GROUP)) {
          throw new Error(
            `Build ${build} did not reach the "${TESTFLIGHT_GROUP}" group within 15 minutes; turn on its automatic distribution.`,
          )
        }
        return
      }
    }
    if (state === 'FAILED' || state === 'INVALID')
      throw new Error(`Apple rejected build ${build}: ${state}`)
    if (Date.now() > deadline) throw new Error(`Build ${build} still ${state} after 45 minutes.`)
    await Bun.sleep(30_000)
  }
}

if (import.meta.main) {
  const [mode, ...rest] = process.argv.slice(2)
  try {
    if (mode === 'check') await check()
    else if (mode === 'stamp' && rest[0]) {
      writeFileSync(
        appJsonPath,
        stampAppJson(readFileSync(appJsonPath, 'utf8'), rest[0], rest[1] || undefined),
      )
      console.log(`app.json stamped: build ${rest[0]}${rest[1] ? `, version ${rest[1]}` : ''}`)
    } else if (mode === 'targets') {
      for (const { target, bundleId, profile: name } of signedTargets(appConfig().expo.ios))
        console.log([target, bundleId, name].join('\t'))
    } else if (mode === 'profile' && rest[0] && rest[1]) await profile(rest[0], rest[1])
    else if (mode === 'await' && rest[0]) await awaitBuild(rest[0])
    else {
      console.error(
        'Usage: bun scripts/ios-release.ts check | stamp <build> [version] | targets | profile <target> <file> | await <build>',
      )
      process.exit(2)
    }
  } catch (error) {
    // Never print the token or key material, including on failure.
    console.error(`iOS release: ${(error as Error).message}`)
    process.exit(1)
  }
}
