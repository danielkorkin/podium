/**
 * THE PHONE NEVER ANSWERS, MERGES OR ACCEPTS AN OFFER TWICE (POD-179).
 *
 * The phone's undo hold repeats a send under one id when it cannot know whether the first one
 * arrived. These run the client's own code (`createEffectOnce`, `submitNow`) against the real
 * composed server, for the three things the hold sends: an answer to a question, a merge, and the
 * message an offer's button sends.
 */
import { randomUUID } from 'node:crypto'
import { issueMergeEffect, sessionAnswerEffect } from '@podium/client-core/spawn-agent'
import { createEffectOnce } from '@podium/client-core/submit-once'
import { asMutationId, type IssueId, mintDeviceId, type SessionId } from '@podium/model'
import { type SyncSubmitInput, submitNow } from '@podium/protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ISSUE_GIT_KIND } from '../issues/git-effects'
import { disposeOracles, makeOracle, type Oracle } from '../sessions/oracle-support'
import { scopedMutationId } from '../sync-write/legacy-receipt'

afterEach(() => disposeOracles())

const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

/** The phone's connection. `loseReplies`: the server does the work and the phone never hears. */
function phoneTo(o: Oracle) {
  const link = { loseReplies: false }
  return {
    link,
    api: {
      sync: {
        submit: {
          mutate: async (input: SyncSubmitInput) => {
            const reply = await o.call.sync.submit(input)
            if (link.loseReplies) throw new Error('Network request failed')
            return reply
          },
        },
      },
    },
  }
}

/** Forget the receipt, as the server does after its keeping time. */
async function forgetReceipt(o: Oracle, mutationId: string): Promise<void> {
  const scoped = scopedMutationId(o.principal, asMutationId(mutationId))
  expect(await o.store.sync.getAppliedMutation(scoped)).toBeDefined()
  vi.spyOn(o.store.sync, 'getAppliedMutation').mockResolvedValue(undefined as never)
}

async function liveAgent(o: Oracle): Promise<SessionId> {
  const { sessionId } = await o.reg.live.sessions.createSession({
    agentKind: 'claude-code',
    cwd: '/p',
  })
  await o.reg.gateway.routeDaemonFrame(o.reg.sessionStore.hostMachine!.id, {
    type: 'bind',
    sessionId,
    cmd: 'claude',
    cwd: '/p',
    agentKind: 'claude-code',
    geometry: { cols: 80, rows: 24 },
  })
  return sessionId
}

describe('an answer to a question', () => {
  async function setup() {
    const o = await makeOracle()
    const sessionId = await liveAgent(o)
    const deliver = vi
      .spyOn(o.reg.live.sessions, 'answerAskUserQuestion')
      .mockResolvedValue({ ok: true })
    const effectId = `eff_${randomUUID()}`
    const { api, link } = phoneTo(o)
    const send = () =>
      createEffectOnce(
        api,
        sessionAnswerEffect({
          effectId,
          sessionId,
          answer: { via: 'menu', choices: [{ optionIndices: [2] }] },
        }),
        { action: 'answer the question' },
      )
    return { o, deliver, effectId, link, send }
  }

  it('is delivered once when the reply was lost and the phone repeats it', async () => {
    const { o, deliver, effectId, link, send } = await setup()
    link.loseReplies = true
    await expect(send()).rejects.toThrow('Network request failed')
    link.loseReplies = false
    expect(await send()).toBe(effectId)
    expect(await send()).toBe(effectId)
    await vi.waitFor(async () =>
      expect((await o.store.effects.get(effectId))?.status).toBe('succeeded'),
    )
    await settle()
    expect(deliver).toHaveBeenCalledTimes(1)
  })

  it('is delivered once when both attempts arrive at the same moment', async () => {
    const { deliver, send } = await setup()
    await Promise.all([send(), send()])
    await settle()
    expect(deliver).toHaveBeenCalledTimes(1)
  })

  it('counts as sent, and is not delivered again, after the server forgot the receipt', async () => {
    const { o, deliver, effectId, send } = await setup()
    await send()
    await settle()
    await forgetReceipt(o, `mut_${effectId}`)
    expect(await send()).toBe(effectId)
    await settle()
    expect(deliver).toHaveBeenCalledTimes(1)
  })
})

describe('a merge', () => {
  async function setup() {
    const o = await makeOracle()
    await o.store.repos.addRepo('/p', o.machineId)
    const id = mintDeviceId('iss_') as IssueId
    await o.call.issues.create({ id, repoPath: '/p', title: 'merge me', startNow: false })
    await o.reg.issues.crud.update(o.reg.issues.reports.store.serverWriter, id, {
      branch: 'issue/1-merge-me',
      parentBranch: 'main',
      worktreePath: '/p/.worktrees/merge-me',
    })
    const effectId = `eff_${randomUUID()}`
    const { api, link } = phoneTo(o)
    const send = () =>
      createEffectOnce(api, issueMergeEffect({ effectId, issueId: id }), { action: 'merge' })
    const merges = () => o.store.machineCommands.openOfKind(o.machineId, ISSUE_GIT_KIND.merge)
    return { o, effectId, link, send, merges }
  }

  it('is asked of the machine once when the reply was lost and the person confirms again', async () => {
    const { effectId, link, send, merges } = await setup()
    link.loseReplies = true
    await expect(send()).rejects.toThrow('Network request failed')
    expect(await merges()).toHaveLength(1)
    link.loseReplies = false
    expect(await send()).toBe(effectId)
    expect(await merges()).toHaveLength(1)
  })

  it('is not asked again after the server forgot the receipt', async () => {
    const { o, effectId, send, merges } = await setup()
    await send()
    await forgetReceipt(o, `mut_${effectId}`)
    expect(await send()).toBe(effectId)
    expect(await merges()).toHaveLength(1)
  })
})

describe('the message of an offer’s button', () => {
  it('is stored and handed over once when the reply was lost', async () => {
    const o = await makeOracle()
    const sessionId = await liveAgent(o)
    const dispatch = vi.spyOn(o.reg.services.messageGate, 'dispatch')
    const mutationId = `msg_${randomUUID()}`
    const { api, link } = phoneTo(o)
    const send = () =>
      submitNow(api, 'sessions.sendText', { sessionId, text: 'Merge it' }, { mutationId })
    link.loseReplies = true
    await expect(send()).rejects.toThrow('Network request failed')
    link.loseReplies = false
    const handedOver = dispatch.mock.calls.length
    await send()
    await send()
    expect(await o.store.messages.getMessage(mutationId)).not.toBeNull()
    expect(dispatch).toHaveBeenCalledTimes(handedOver)
  })
})
