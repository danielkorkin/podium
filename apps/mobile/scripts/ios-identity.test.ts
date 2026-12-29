// @vitest-environment node
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { signedTargets } from './ios-release'

const configure = createRequire(import.meta.url)('../app.config.js')
const root = resolve(import.meta.dirname, '..')
const app = JSON.parse(readFileSync(resolve(root, 'app.json'), 'utf8')).expo

type Plugin = string | [string, Record<string, unknown>]
function build(env: Record<string, string> = {}) {
  for (const name of ['BUNDLE_ID', 'TEAM_ID', 'APP_GROUP', 'PUSH'])
    vi.stubEnv(`PODIUM_IOS_${name}`, env[`PODIUM_IOS_${name}`] ?? '')
  const config = configure({ config: structuredClone(app) })
  const options = (name: string) =>
    (config.plugins as Plugin[]).find((plugin): plugin is [string, Record<string, unknown>] =>
      Array.isArray(plugin) ? plugin[0] === name : false,
    )?.[1]
  return {
    config,
    widgets: options('expo-widgets'),
    push: options('./plugins/with-push-capability'),
  }
}

afterEach(() => vi.unstubAllEnvs())

describe('iOS signing identity', () => {
  it("builds Podium's own app when nothing is overridden", () => {
    const { config, widgets, push } = build()
    expect(config.ios.bundleIdentifier).toBe('dev.podium.mobile')
    expect(config.ios.appleTeamId).toBe(app.ios.appleTeamId)
    expect(widgets).toMatchObject({
      bundleIdentifier: 'dev.podium.mobile.widgets',
      groupIdentifier: 'group.dev.podium.mobile',
      enablePushNotifications: true,
    })
    expect(push).toEqual({ enabled: true })
  })

  it("moves every ID to a self-builder's team", () => {
    const { config, widgets } = build({
      PODIUM_IOS_BUNDLE_ID: 'com.example.podium',
      PODIUM_IOS_TEAM_ID: 'ABCDE12345',
    })
    expect(config.ios).toMatchObject({
      bundleIdentifier: 'com.example.podium',
      appleTeamId: 'ABCDE12345',
    })
    expect(widgets).toMatchObject({
      bundleIdentifier: 'com.example.podium.widgets',
      groupIdentifier: 'group.com.example.podium',
    })
    expect(JSON.stringify([config.ios, config.plugins])).not.toContain('dev.podium.mobile')
  })

  it('accepts another app group and a build without push', () => {
    const { widgets, push } = build({
      PODIUM_IOS_APP_GROUP: 'group.com.example.shared',
      PODIUM_IOS_PUSH: '0',
    })
    expect(widgets).toMatchObject({
      groupIdentifier: 'group.com.example.shared',
      enablePushNotifications: false,
    })
    expect(push).toEqual({ enabled: false })
  })

  it('refuses values Apple would refuse later', () => {
    expect(() => build({ PODIUM_IOS_BUNDLE_ID: 'podium' })).toThrow(/PODIUM_IOS_BUNDLE_ID/)
    expect(() => build({ PODIUM_IOS_TEAM_ID: 'me' })).toThrow(/PODIUM_IOS_TEAM_ID/)
    expect(() => build({ PODIUM_IOS_APP_GROUP: 'com.example' })).toThrow(/PODIUM_IOS_APP_GROUP/)
    expect(() => build({ PODIUM_IOS_TEAM_ID: 'ABCDE12345' })).toThrow(/PODIUM_IOS_BUNDLE_ID too/)
  })

  it('names the same bundle IDs and profiles in the export options', () => {
    const plist = readFileSync(resolve(root, 'release/ExportOptions.plist'), 'utf8')
    for (const { bundleId, profile } of signedTargets(app.ios, {}))
      expect(plist).toContain(`<key>${bundleId}</key><string>${profile}</string>`)
  })
})
