/**
 * ONE TOOL-LESS TURN ON A LOGIN THIS MACHINE HOLDS (`harness.one-shot`; credential management
 * §9). The agent program itself makes the call, in the home of the machine's own login, so the
 * login is read and refreshed by its program only and never leaves the machine. The turn has no
 * tools and saves no session, so asking twice changes nothing here. The prompt goes in on
 * stdin; neither it nor the answer is logged.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CLAUDE_ONE_SHOT_DEFAULT_MODEL,
  claudeOneShotArgs,
  harnessChildEnv,
  harnessCommand,
  noAgentTerms,
  parseClaudeOneShot,
} from '@podium/harness'
import { HarnessAgent } from '@podium/model'
import { MACHINE_QUERY_KINDS, type QueryAnswer, type QueryParsedRequest } from '@podium/protocol'
import { ownLoginContextFor } from '../harness-management'
import { type QueryRunContext, registerQueryKind } from '../machine-queries/kinds'

/** Shorter than the query's 125 s, so a slow turn comes back as a sentence, not a `timeout`. */
const ONE_SHOT_TIMEOUT_MS = 110_000

type Kind = typeof MACHINE_QUERY_KINDS.harnessOneShot

export async function answerOneShot(
  request: QueryParsedRequest<Kind>,
  ctx: Pick<QueryRunContext, 'managementAccount' | 'signal'>,
): Promise<QueryAnswer<Kind>> {
  const kind = HarnessAgent.enum['claude-code']
  if (request.harness !== kind) {
    return { ok: false, error: `${request.harness} has no one-shot turn on this machine.` }
  }
  const account = await ctx.managementAccount?.()
  const context = account && ownLoginContextFor(account, kind)
  if (!context) return { ok: false, error: 'Claude Code is not installed on this machine.' }
  // An empty folder: no project instructions are read into the turn.
  const cwd = await mkdtemp(join(tmpdir(), 'podium-one-shot-'))
  try {
    const command = harnessCommand(
      context,
      {
        args: claudeOneShotArgs({
          model: request.model === 'auto' ? CLAUDE_ONE_SHOT_DEFAULT_MODEL : request.model,
          system: request.system,
          effort: request.effort,
        }),
      },
      noAgentTerms('answers one prompt without tools'),
    )
    // No session credential: an inherited key is stripped, so the home's login answers.
    const { env } = harnessChildEnv(context, { wiringEnv: command.env })
    return await new Promise((resolve) => {
      const child = execFile(
        command.cmd,
        command.args,
        { cwd, env, signal: ctx.signal, timeout: ONE_SHOT_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
        (error, stdout) => {
          const answer = parseClaudeOneShot(stdout)
          if (answer) return resolve(answer)
          // Never `error.message`: it quotes the command, and with it the prompt.
          resolve({
            ok: false,
            error: error?.killed
              ? 'Claude Code did not answer in time.'
              : `Claude Code ended without an answer (${error?.code ?? 'no output'}).`,
          })
        },
      )
      // A program that ends before it reads closes the pipe; its answer still counts.
      child.stdin?.once('error', () => undefined)
      child.stdin?.end(request.prompt)
    })
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

registerQueryKind(MACHINE_QUERY_KINDS.harnessOneShot, answerOneShot)
