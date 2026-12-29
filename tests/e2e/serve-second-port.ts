/**
 * PREVIEWS ON A SECOND PORT, FOR REAL BROWSERS (POD-24; browser/second-port.browser.e2e.ts): a real
 * server, a machine, two apps in checkouts of Alice's own tasks, and the proxy an operator would
 * have, which holds the certificate for `podium.example`. Alice is alone at first.
 *
 * Prints one line, `READY <json>`, and ends on SIGTERM or with its parent.
 */
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net, { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { EDGE_ROWS, PROCEDURE_VERDICTS } from '../../apps/server/src/api-surface'
import {
  REPO_PATH,
  startTwoMemberInstance,
} from '../../apps/server/src/test-support/two-member-instance'
import { applyHarnessEnv } from './harness-env'
import { startPreviewMachine } from './preview-machine'

/** One request that reached Podium's own port, and what it was told. */
export interface FrontRequest {
  readonly url: string
  readonly method: string
  readonly status: number
  readonly site?: string
  /** It carried a cookie under the sign-in's name. */
  readonly signIn: boolean
}

export interface SecondPortServer {
  readonly proxy: string
  readonly log: string
  readonly machineId: string
  readonly apps: readonly { readonly root: string; readonly port: number }[]
  readonly alice: { readonly email: string; readonly password: string }
  /** Every route and socket of the server, as addresses. */
  readonly routes: readonly { readonly method: string; readonly path: string }[]
}

const harness = applyHarnessEnv(0)
process.env.PODIUM_DEVELOPMENT = '1'
process.env.PODIUM_UPDATE_FEED_POLLING = 'off'
delete process.env.PODIUM_PASSWORD

const listen = (server: net.Server): Promise<number> =>
  new Promise((done) =>
    server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)),
  )
const freePort = async (): Promise<number> => {
  const server = net.createServer()
  const port = await listen(server)
  await new Promise((closed) => server.close(closed))
  return port
}

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'second-port-')))
const previewPort = await freePort()
const instance = await startTwoMemberInstance({
  runtimeWorkers: true,
  config: {
    publicUrl: 'https://podium.example',
    trustedProxyHops: 1,
    signInCookies: 'http-only',
    preview: { port: previewPort, secondPort: 8443 },
  },
})
const { memberships } = instance.handle.identity
for (const name of ['bob', 'carol'] as const)
  await memberships.remove({
    actor: { memberId: instance.members.alice.id },
    memberId: instance.members[name].id,
  })
const machine = await startPreviewMachine(instance, dir)
const children: ReturnType<typeof spawn>[] = []
// Also when something below fails.
process.once('exit', () => {
  for (const child of children) child.kill()
  try {
    process.kill(machine.pid, 'SIGKILL')
  } catch {
    // It stopped already.
  }
  for (const path of [dir, harness.base]) rmSync(path, { recursive: true, force: true })
})

/** Answers with the headers its caller asks for, and with a page that does nothing by itself. */
const APP = `
const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(request) {
  const headers = new Headers({ 'content-type': 'text/html', 'x-app': 'yes' })
  for (const [name, value] of JSON.parse(new URL(request.url).searchParams.get('headers') ?? '[]')) headers.append(name, value)
  return new Response('<!doctype html><title>app</title><p id=cookies>' + (request.headers.get('cookie') ?? 'none') + '</p><p id=folder>' + process.cwd() + '</p>', { headers })
} })
process.stdout.write(String(server.port))`
const store = instance.handle.registry.sessionStore
const alice = await instance.as('alice')
const apps: { root: string; port: number }[] = []
const repo = join(dir, 'repo')
await store.repos.addRepo(repo, machine.machineId)
for (const name of ['orders', 'other']) {
  const root = join(dir, name)
  mkdirSync(root)
  const task = await alice.trpc.issues.create.mutate({
    repoPath: REPO_PATH,
    title: name,
    startNow: false,
  })
  const { crud, reports } = instance.handle.registry.issues
  await crud.update(reports.store.serverWriter, task.id, {
    worktreePath: root,
    machineId: machine.machineId,
  })
  const child = spawn('bun', ['-e', APP], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] })
  children.push(child)
  apps.push({
    root,
    port: Number(await new Promise((said) => child.stdout?.once('data', said))),
  })
}

await instance.handle.registry.live.checkouts.applyReport(machine.machineId, {
  path: repo,
  kind: 'repository',
  worktrees: apps.map(({ root }) => ({ path: root })),
} as never)

// --- The proxy ---------------------------------------------------------------------------------
const log: FrontRequest[] = []
const key = join(dir, 'key.pem')
const cert = join(dir, 'cert.pem')
execFileSync(
  'openssl',
  `req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=podium.example -keyout ${key} -out ${cert}`.split(
    ' ',
  ),
  { stdio: 'ignore' },
)
const behind = (request: http.IncomingMessage) => {
  const { host } = request.headers
  const port =
    host === 'podium.example'
      ? instance.handle.port
      : host === 'podium.example:8443'
        ? previewPort
        : undefined
  const headers = {
    ...request.headers,
    'x-forwarded-proto': 'https',
    'x-forwarded-for': '203.0.113.9',
  }
  const note = (status: number) => {
    if (host === 'podium.example')
      log.push({
        url: request.url ?? '',
        method: request.method ?? '',
        status,
        site: request.headers['sec-fetch-site'] as string | undefined,
        signIn: (request.headers.cookie ?? '').includes('podium.session_token='),
      })
  }
  return { port, note, options: { port, path: request.url, method: request.method, headers } }
}
const front = https.createServer(
  { key: readFileSync(key), cert: readFileSync(cert), maxHeaderSize: 1 << 20 },
  (request, response) => {
    const { port, note, options } = behind(request)
    if (port === undefined) {
      // Another site, which sends the browser on to wherever it is told.
      const to = new URL(request.url ?? '/', 'https://other.example').searchParams.get('to')
      response.writeHead(to ? 307 : 200, to ? { location: to } : { 'content-type': 'text/html' })
      return response.end()
    }
    const up = http.request({ host: '127.0.0.1', ...options }, (answer) => {
      note(answer.statusCode ?? 0)
      response.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(response)
    })
    up.on('error', () => response.destroy())
    request.pipe(up)
  },
)
front.on('upgrade', (request: http.IncomingMessage, socket: Duplex, head: Buffer) => {
  const { port, note, options } = behind(request)
  if (port === undefined) return socket.destroy()
  const up = http.request({ host: '127.0.0.1', ...options })
  const start = (answer: http.IncomingMessage) =>
    `HTTP/1.1 ${answer.statusCode} x\r\n${Object.entries(answer.headers)
      .map(([name, value]) => `${name}: ${value}`)
      .join('\r\n')}\r\n\r\n`
  up.on('upgrade', (answer, upstream) => {
    note(101)
    socket.write(start(answer))
    upstream.pipe(socket).pipe(upstream)
    upstream.on('error', () => socket.destroy())
  })
  up.on('response', (answer) => {
    note(answer.statusCode ?? 0)
    socket.end(start(answer))
  })
  up.on('error', () => socket.destroy())
  socket.on('error', () => up.destroy())
  up.end(head)
})
const frontPort = await listen(front)
// Every name the browser asks for is the front's.
const proxy = http.createServer((_request, response) => {
  response.setHeader('content-type', 'application/json')
  response.end(JSON.stringify(log))
})
proxy.on('connect', (_request: http.IncomingMessage, socket: Duplex) => {
  const up = net.connect(frontPort, '127.0.0.1', () => {
    socket.write('HTTP/1.1 200 OK\r\n\r\n')
    up.pipe(socket).pipe(up)
  })
  up.on('error', () => socket.destroy())
  socket.on('error', () => up.destroy())
})
const proxyOrigin = `http://127.0.0.1:${await listen(proxy)}`

const routes = [
  ...EDGE_ROWS.flatMap(({ entry }) => {
    const [, kind, rest] = /^(http|socket):(.+)$/.exec(entry) ?? []
    if (!kind || !rest) return []
    const [method, path] = kind === 'http' ? rest.split(' ') : ['SOCKET', rest]
    return [{ method: method as string, path: (path as string).replace(/:\w+|\*/g, 'x') }]
  }),
  ...[...PROCEDURE_VERDICTS.keys()].map((entry) => ({
    method: 'ALL',
    path: `/trpc/${entry.replace(/^trpc:/, '')}`,
  })),
]
const { email, password } = instance.members.alice
const ready: SecondPortServer = {
  proxy: proxyOrigin,
  log: proxyOrigin,
  machineId: machine.machineId,
  apps,
  alice: { email, password },
  routes,
}
console.log(`READY ${JSON.stringify(ready)}`)

const stop = async () => {
  front.closeAllConnections()
  proxy.closeAllConnections()
  await machine.stop()
  await instance.close()
  process.exit(0)
}
process.once('SIGTERM', stop)
// The test runner is gone.
const parent = process.ppid
setInterval(() => process.ppid === parent || void stop(), 2000).unref()
