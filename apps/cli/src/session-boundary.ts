/**
 * Whether a `podium` command run by an agent would reach the Podium that runs that agent's
 * session (ADR 3 D14, amended 2026-12-29).
 *
 * PODIUM_NO_RELAY=1 drops the inherited agent relay, and with it the limits set for agents:
 * the command then calls the server as the person. That is right for a separate instance an
 * agent tests against, and wrong for the instance that runs the agent. This prevents
 * accidents. It does not contain an agent that means to get around it: everything read here
 * comes from the agent's own environment, and the agent runs as the person's OS user.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  type EnvSource,
  localServerUrl,
  type PodiumConfig,
  resolveInstanceId,
} from '@podium/runtime/config'
import {
  defaultInstancePorts,
  instanceStateDir,
  readInstanceStateIdentity,
} from '@podium/runtime/instance'
import { resolveServerEndpoint } from './operator-client'

/** Any problem reads as unknown: the claim that follows in `main` reports a damaged root. */
function attempt<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}

/** Read directly: `loadConfig` caches, and refuses a root of an instance other than the selected one. */
function configAt(dir: string | undefined): PodiumConfig {
  if (dir === undefined) return {}
  const parsed = attempt(() => JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')))
  return typeof parsed === 'object' && parsed !== null ? (parsed as PodiumConfig) : {}
}

const uuidAt = (dir: string | undefined): string | undefined => {
  const marker = dir === undefined ? undefined : attempt(() => readInstanceStateIdentity(dir))
  return marker?.version === 2 ? marker.instanceUuid : undefined
}

/** The server a config and environment dial, with every loopback name written alike. */
function originOf(config: PodiumConfig, env: EnvSource): string | undefined {
  return attempt(() => {
    const url = new URL(resolveServerEndpoint(config, env).origin)
    if (['127.0.0.1', '[::1]'].includes(url.hostname)) url.hostname = 'localhost'
    return url.origin
  })
}

/**
 * Same state root (by its minted id), or same server address. The address matters on its own:
 * a session inherits PODIUM_PORT, so `--instance green` alone still dials the session's server.
 */
export function targetsSessionInstance(env: EnvSource = process.env): boolean {
  const sessionInstance = env.PODIUM_SESSION_INSTANCE || resolveInstanceId(env)
  const sessionUuid = env.PODIUM_INSTANCE_UUID
  const targetRoot = attempt(() => instanceStateDir(resolveInstanceId(env), env))
  if (sessionUuid && uuidAt(targetRoot) === sessionUuid) return true
  if (!sessionUuid && !env.PODIUM_STATE_DIR && resolveInstanceId(env) === sessionInstance)
    return true

  const sessionRoot = attempt(() =>
    instanceStateDir(sessionInstance, { ...env, PODIUM_STATE_DIR: undefined }),
  )
  const known = !sessionUuid || uuidAt(sessionRoot) === sessionUuid
  const sessionConfig = known ? configAt(sessionRoot) : {}
  const sessionOrigin =
    originOf(sessionConfig, { PODIUM_INSTANCE: sessionInstance, PODIUM_HOST: env.PODIUM_HOST }) ??
    localServerUrl(defaultInstancePorts(sessionInstance).server, { PODIUM_HOST: env.PODIUM_HOST })
  return originOf(configAt(targetRoot), env) === sessionOrigin
}

/** Why this command may not run without the relay, or undefined where it may. */
export function noRelayRefusal(env: EnvSource = process.env): string | undefined {
  // PODIUM_AGENT_RELAY marks an agent. A shell session has only PODIUM_SESSION_RELAY: it is
  // the person at their own terminal, and keeps the switch.
  if (!env.PODIUM_NO_RELAY || !(env.PODIUM_AGENT_RELAY ?? env.PODIUM_ISSUE_RELAY)) return undefined
  if (!targetsSessionInstance(env)) return undefined
  return (
    'podium: PODIUM_NO_RELAY=1 is refused here, because this command would reach the Podium that ' +
    'runs this agent session and act as the person. Unset PODIUM_NO_RELAY to run it as this ' +
    'session. To reach a separate instance, select it with PODIUM_INSTANCE or PODIUM_STATE_DIR ' +
    'and set PODIUM_PORT to its own port.'
  )
}
