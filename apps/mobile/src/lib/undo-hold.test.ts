import { describe, expect, it, vi } from 'vitest'
import {
  type HoldHandover,
  HoldRefused,
  holdHandover,
  UNDO_HOLD_MS,
  UNDO_HOLD_SCREEN_READER_MS,
  UndoHold,
  undoBarFor,
} from './undo-hold'

/** One phone: its disk and clock outlive the app process, as on a real one. */
function phone() {
  let disk: string | null = null
  let now = 1_000_000
  let ids = 0
  let run: HoldHandover = holdHandover()
  let timer: { run: () => void; at: number } | null = null
  const settle = async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve()
  }
  return {
    disk: () => disk,
    settle,
    /** Ends the app process: only the disk is left. */
    kill: () => {
      run = holdHandover()
    },
    open: (online = true, { owner = 'server-a:member-1', holdMs = UNDO_HOLD_MS } = {}) => {
      timer = null
      return new UndoHold({
        owner,
        holdMs: () => holdMs,
        read: () => disk,
        write: (value) => {
          disk = value
        },
        newId: () => `send-${++ids}`,
        now: () => now,
        schedule: (run, ms) => {
          const mine = { run, at: now + ms }
          timer = mine
          return () => {
            if (timer === mine) timer = null
          }
        },
        online,
        handover: run,
      })
    },
    pass: async (ms: number) => {
      const until = now + ms
      while (timer && timer.at <= until) {
        const due = timer
        timer = null
        now = Math.max(now, due.at)
        due.run()
        await settle()
      }
      now = until
      await settle()
    },
    setClock: (delta: number) => {
      now += delta
    },
  }
}

/** A server that does each id once, as the real one does. */
function server() {
  const done: string[] = []
  const attempts: string[] = []
  let open = true
  let failure: Error | null = null
  let losesReply = false
  return {
    done,
    attempts,
    fail: (error: Error | null) => {
      failure = error
    },
    loseReply: (on: boolean) => {
      losesReply = on
    },
    settleElsewhere: () => {
      open = false
    },
    kind: {
      final: false,
      send: async (_payload: unknown, id: string) => {
        attempts.push(id)
        if (failure) throw failure
        if (!done.includes(id)) done.push(id)
        if (losesReply) throw new Error('Network request failed')
      },
      stillOpen: () => open,
    },
  }
}

const answer = (message = 'Answer: Keep the edit', subject = 'question-1') => ({
  kind: 'answer',
  subject,
  payload: { choice: message },
  message,
})

const merge = () => ({
  kind: 'merge',
  subject: 'merge-task-1',
  payload: {},
  message: 'Merge “Dark mode”',
})

function start(online = true) {
  const device = phone()
  const remote = server()
  const hold = device.open(online)
  hold.register('answer', remote.kind)
  hold.register('merge', { ...remote.kind, final: true })
  return { device, remote, hold }
}

const only = (hold: UndoHold) => {
  const [entry, ...rest] = hold.getSnapshot()
  expect(rest).toEqual([])
  if (!entry) throw new Error('nothing held')
  return entry
}

describe('the hold', () => {
  it('sends once, after six seconds and not before', async () => {
    const { device, remote, hold } = start()
    expect(hold.hold(answer())).toBe(true)
    await device.pass(UNDO_HOLD_MS - 1)
    expect(remote.done).toEqual([])
    await device.pass(1)
    expect(remote.done).toHaveLength(1)
    expect(hold.getSnapshot()).toEqual([])
    expect(device.disk()).toBeNull()
    await device.pass(600_000)
    expect(remote.attempts).toHaveLength(1)
  })

  it('sends nothing after Undo, also not after a restart', async () => {
    const { device, remote, hold } = start()
    hold.hold(answer())
    await device.pass(3_000)
    expect(hold.undo(only(hold).id)).toBe(true)
    await device.pass(60_000)
    hold.dispose()
    device.kill()
    device.open().register('answer', remote.kind)
    await device.settle()
    expect(remote.attempts).toEqual([])
  })

  it('refuses Undo once the send has started', async () => {
    const { device, remote, hold } = start()
    let finish = () => {}
    hold.register('answer', {
      ...remote.kind,
      send: () => new Promise<void>((resolve) => (finish = resolve)),
    })
    hold.hold(answer())
    const { id } = only(hold)
    await device.pass(UNDO_HOLD_MS)
    expect(hold.canUndo(id)).toBe(false)
    expect(hold.undo(id)).toBe(false)
    expect(undoBarFor(only(hold)).action).toBeNull()
    finish()
    await device.settle()
    expect(hold.getSnapshot()).toEqual([])
  })

  it('replaces the first choice while it is held, and turns away a second one after that', async () => {
    const { device, remote, hold } = start()
    const sent = vi.fn(async () => {
      throw new Error('Network request failed')
    })
    hold.register('answer', { ...remote.kind, send: sent })
    hold.hold(answer('Answer: Keep the edit'))
    await device.pass(2_000)
    expect(hold.hold(answer('Answer: Keep it deleted'))).toBe(true)
    expect(only(hold).message).toBe('Answer: Keep it deleted')
    await device.pass(UNDO_HOLD_MS)
    expect(sent).toHaveBeenCalledTimes(1)
    expect(hold.hold(answer('Answer: Keep the edit'))).toBe(false)
  })

  it('holds two different questions side by side', async () => {
    const { device, remote, hold } = start()
    hold.hold(answer('One', 'question-1'))
    await device.pass(1_000)
    hold.hold(answer('Two', 'question-2'))
    await device.pass(5_000)
    expect(remote.done).toHaveLength(1)
    await device.pass(1_000)
    expect(remote.done).toHaveLength(2)
  })

  it('does not hold longer when the clock is set back', async () => {
    const { device, remote, hold } = start()
    hold.hold(answer())
    device.setClock(-3_600_000)
    hold.leaving()
    await device.settle()
    expect(remote.done).toHaveLength(1)
  })
})

describe('the question closes', () => {
  it('during the hold: nothing is sent, and the person is told', async () => {
    const { device, remote, hold } = start()
    hold.hold(answer())
    await device.pass(3_000)
    remote.settleElsewhere()
    await device.pass(600_000)
    expect(remote.attempts).toEqual([])
    expect(undoBarFor(only(hold))).toEqual({
      message: 'Answer: Keep the edit. Not sent: the question has changed or was already answered',
      action: 'recover',
    })
  })

  it('during the hold, and the person leaves the app: nothing is sent', async () => {
    const { device, remote, hold } = start()
    hold.hold(answer())
    remote.settleElsewhere()
    hold.leaving()
    await device.settle()
    expect(remote.attempts).toEqual([])
  })

  it('is not known yet: goes when the hold ends in front of the person', async () => {
    const { device, remote, hold } = start()
    hold.register('answer', { ...remote.kind, stillOpen: () => undefined })
    hold.hold(answer())
    await device.pass(UNDO_HOLD_MS)
    expect(remote.done).toHaveLength(1)
  })

  it('after a lost reply and a restart: a reply is asked about, not repeated', async () => {
    const { device, remote, hold } = start()
    // Free text: the server does not know which question it was for.
    hold.register('reply', remote.kind)
    remote.loseReply(true)
    hold.hold({ ...answer('Reply: Keep it'), kind: 'reply' })
    await device.pass(UNDO_HOLD_MS)
    remote.settleElsewhere()
    hold.dispose()
    device.kill()
    const next = device.open()
    next.register('reply', remote.kind)
    await device.pass(600_000)
    expect(remote.attempts).toHaveLength(1)
    expect(undoBarFor(only(next))).toEqual({
      message: 'Reply: Keep it: this may not have arrived. Do it now?',
      action: 'confirm',
    })
    // The person says yes: the same id, so one that did arrive is not done again.
    remote.loseReply(false)
    next.confirm(only(next).id)
    await device.settle()
    expect(remote.attempts).toHaveLength(2)
    expect(remote.done).toHaveLength(1)
  })
})

describe('leaving the app', () => {
  it('sends at once when the app goes to the background', async () => {
    const { device, remote, hold } = start()
    hold.hold(answer())
    hold.leaving()
    await device.settle()
    expect(remote.done).toHaveLength(1)
  })

  it('sends after a kill during the hold, under the same id', async () => {
    const { device, remote, hold } = start()
    hold.hold(answer())
    const { id } = only(hold)
    hold.dispose()
    device.kill()
    const next = device.open()
    next.register('answer', remote.kind)
    await device.settle()
    expect(remote.done).toEqual([id])
    // It went late, so the person is told; the notice goes by itself and is never saved.
    expect(undoBarFor(only(next))).toEqual({
      message: 'Answer: Keep the edit. Sent',
      action: null,
    })
    expect(device.disk()).toBeNull()
    await device.pass(5_000)
    expect(next.getSnapshot()).toEqual([])
  })

  it('does it once when the app is killed after the server took it but before the reply', async () => {
    const { device, remote, hold } = start()
    remote.loseReply(true)
    hold.hold(answer())
    await device.pass(UNDO_HOLD_MS)
    // The answer itself closed the question: that must not read as "not sent".
    remote.settleElsewhere()
    hold.dispose()
    device.kill()
    remote.loseReply(false)
    const next = device.open()
    next.register('answer', { ...remote.kind, serverChecks: true })
    await device.settle()
    expect(remote.attempts).toHaveLength(2)
    expect(new Set(remote.attempts).size).toBe(1)
    expect(remote.done).toHaveLength(1)
    expect(device.disk()).toBeNull()
  })

  it('is saved as attempted before the first request leaves', async () => {
    const { device, remote, hold } = start()
    let onDisk = ''
    hold.register('answer', {
      ...remote.kind,
      send: async () => {
        onDisk = device.disk() ?? ''
      },
    })
    hold.hold(answer())
    await device.pass(UNDO_HOLD_MS)
    expect(JSON.parse(onDisk)[0]).toMatchObject({ attempted: true })
  })

  it('waits for the screen that knows how to send it, and for its data', async () => {
    const { device, remote, hold } = start()
    hold.hold(answer())
    hold.dispose()
    device.kill()
    const next = device.open()
    await device.pass(60_000)
    expect(only(next).state).toBe('waiting')
    let known: boolean | undefined
    next.register('answer', { ...remote.kind, stillOpen: () => known })
    await device.pass(60_000)
    expect(remote.attempts).toEqual([])
    known = true
    next.recheck()
    await device.settle()
    expect(remote.done).toHaveLength(1)
  })
})

describe('no connection', () => {
  it('keeps it offline, still undoable, and sends it when back', async () => {
    const { device, remote, hold } = start(false)
    hold.hold(answer())
    await device.pass(600_000)
    const entry = only(hold)
    expect(undoBarFor(entry)).toEqual({
      message: 'Answer: Keep the edit. Saved, sends when you’re back online',
      action: 'undo',
    })
    expect(hold.canUndo(entry.id)).toBe(true)
    hold.setOnline(true)
    await device.settle()
    expect(remote.done).toEqual([entry.id])
  })

  it('sends nothing to a question that was settled meanwhile, and says so', async () => {
    const { device, remote, hold } = start(false)
    hold.hold(answer())
    await device.pass(600_000)
    remote.settleElsewhere()
    hold.setOnline(true)
    await device.settle()
    expect(remote.attempts).toEqual([])
    expect(only(hold)).toMatchObject({ state: 'refused' })
    hold.discard(only(hold).id)
    expect(hold.getSnapshot()).toEqual([])
  })

  it('repeats under one id after a lost reply, and the server does it once', async () => {
    const { device, remote, hold } = start()
    remote.loseReply(true)
    hold.hold(answer())
    await device.pass(UNDO_HOLD_MS)
    expect(undoBarFor(only(hold)).action).toBeNull()
    remote.loseReply(false)
    await device.pass(60_000)
    expect(remote.attempts).toHaveLength(2)
    expect(remote.done).toHaveLength(1)
    expect(hold.getSnapshot()).toEqual([])
  })
})

describe('a refusal', () => {
  it('is kept with its reason, not retried by itself, and can be tried again', async () => {
    const { device, remote, hold } = start()
    remote.fail(new HoldRefused('the branch has conflicts'))
    hold.hold(answer('Merge'))
    await device.pass(600_000)
    expect(remote.attempts).toHaveLength(1)
    expect(undoBarFor(only(hold))).toEqual({
      message: 'Merge. Not sent: the branch has conflicts',
      action: 'recover',
    })
    remote.fail(null)
    hold.retry(only(hold).id)
    await device.settle()
    expect(remote.done).toHaveLength(1)
    expect(remote.done[0]).not.toBe(remote.attempts[0])
  })

  it('survives a restart as a refusal', async () => {
    const { device, remote, hold } = start()
    remote.fail(new HoldRefused('no'))
    hold.hold(answer())
    await device.pass(UNDO_HOLD_MS)
    hold.dispose()
    device.kill()
    const next = device.open()
    next.register('answer', remote.kind)
    await device.pass(60_000)
    expect(only(next).state).toBe('refused')
    expect(remote.attempts).toHaveLength(1)
  })
})

it('drops unreadable saved entries instead of failing to open', () => {
  for (const raw of ['', '{', '{}', '[null, 3, {"id": 1}]'])
    expect(
      new UndoHold({
        owner: 'x',
        read: () => raw,
        write: () => {},
        newId: () => 'x',
      }).getSnapshot(),
    ).toEqual([])
})

describe('what cannot be taken back', () => {
  it('goes after the hold, and at once when the app goes to the background', async () => {
    const { device, remote, hold } = start()
    hold.hold(merge())
    await device.pass(UNDO_HOLD_MS)
    expect(remote.done).toHaveLength(1)
    hold.hold(merge())
    hold.leaving()
    await device.settle()
    expect(remote.done).toHaveLength(2)
  })

  it('is asked again after a kill, and sends nothing by itself', async () => {
    const { device, remote, hold } = start()
    hold.hold(merge())
    const { id } = only(hold)
    hold.dispose()
    device.kill()
    const next = device.open()
    next.register('merge', { ...remote.kind, final: true })
    await device.pass(600_000)
    expect(remote.attempts).toEqual([])
    expect(undoBarFor(only(next))).toEqual({
      message: 'Merge “Dark mode”: not sent yet. Do it now?',
      action: 'confirm',
    })
    expect(next.confirm(id)).toBe(true)
    await device.settle()
    expect(remote.done).toEqual([id])
  })

  it('is asked again when the hold ended offline, also after coming back', async () => {
    const { device, remote, hold } = start(false)
    hold.hold(merge())
    await device.pass(UNDO_HOLD_MS)
    const { id } = only(hold)
    expect(only(hold).state).toBe('confirm')
    expect(hold.confirm(id)).toBe(false)
    hold.setOnline(true)
    await device.pass(600_000)
    expect(remote.attempts).toEqual([])
    hold.discard(id)
    expect(hold.getSnapshot()).toEqual([])
  })

  it('is not repeated by itself after a lost reply; confirming repeats the same id', async () => {
    const { device, remote, hold } = start()
    remote.loseReply(true)
    hold.hold(merge())
    await device.pass(600_000)
    expect(remote.attempts).toHaveLength(1)
    expect(undoBarFor(only(hold)).message).toBe(
      'Merge “Dark mode”: this may not have arrived. Do it now?',
    )
    remote.loseReply(false)
    hold.confirm(only(hold).id)
    await device.settle()
    expect(remote.attempts).toHaveLength(2)
    expect(remote.done).toHaveLength(1)
  })

  it('is not done when it no longer applies', async () => {
    const { device, remote, hold } = start(false)
    hold.hold(merge())
    await device.pass(UNDO_HOLD_MS)
    remote.settleElsewhere()
    hold.setOnline(true)
    hold.confirm(only(hold).id)
    await device.settle()
    expect(remote.attempts).toEqual([])
    expect(only(hold).state).toBe('refused')
  })
})

describe('signing out', () => {
  it('sends what is held and says nothing is left', async () => {
    const { remote, hold } = start()
    hold.hold(answer())
    expect(hold.unsent()).toHaveLength(1)
    expect(await hold.sendAll()).toBe(true)
    expect(remote.done).toHaveLength(1)
  })

  it('says so when it could not be sent, and discarding leaves nothing on the phone', async () => {
    const { device, remote, hold } = start(false)
    hold.hold(answer())
    expect(await hold.sendAll()).toBe(false)
    hold.discardAll()
    expect(device.disk()).toBeNull()
    hold.setOnline(true)
    await device.pass(600_000)
    expect(remote.attempts).toEqual([])
  })

  it('never sends one member’s answer as another', async () => {
    const { device, remote, hold } = start()
    hold.hold(answer())
    hold.dispose()
    device.kill()
    const other = device.open(true, { owner: 'server-a:member-2' })
    other.register('answer', remote.kind)
    await device.pass(600_000)
    expect(other.getSnapshot()).toEqual([])
    expect(remote.attempts).toEqual([])
  })
})

it('holds longer for someone using VoiceOver', async () => {
  const device = phone()
  const remote = server()
  const hold = device.open(true, { holdMs: UNDO_HOLD_SCREEN_READER_MS })
  hold.register('answer', remote.kind)
  hold.hold(answer())
  await device.pass(UNDO_HOLD_SCREEN_READER_MS - 1)
  expect(remote.attempts).toEqual([])
  await device.pass(1)
  expect(remote.done).toHaveLength(1)
})

describe('replacing the data layer while the app runs', () => {
  const replace = ({ device, remote, hold }: ReturnType<typeof start>, online = true) => {
    hold.dispose()
    const next = device.open(online)
    next.register('answer', remote.kind)
    next.register('merge', { ...remote.kind, final: true })
    return next
  }

  it.each([
    ['answer', answer()] as const,
    ['merge', merge()] as const,
  ])('goes on with the time that was left: %s', async (_name, choice) => {
    const app = start()
    app.hold.hold(choice)
    await app.device.pass(2_000)
    const next = replace(app)
    expect(only(next)).toMatchObject({ state: 'held', late: false })
    expect(next.canUndo(only(next).id)).toBe(true)
    await app.device.pass(3_999)
    expect(app.remote.done).toEqual([])
    await app.device.pass(1)
    expect(app.remote.done).toHaveLength(1)
    expect(next.getSnapshot()).toEqual([])
  })

  it('leaves two seconds for the bar when the hold ran out in between', async () => {
    const app = start()
    app.hold.hold(merge())
    app.hold.dispose()
    await app.device.pass(9_000)
    const next = replace(app, false)
    expect(only(next).state).toBe('held')
    next.setOnline(true)
    await app.device.pass(1_999)
    expect(app.remote.done).toEqual([])
    await app.device.pass(1)
    expect(app.remote.done).toHaveLength(1)
  })

  it('Undo still works after it', async () => {
    const app = start()
    app.hold.hold(answer())
    const next = replace(app)
    expect(next.undo(only(next).id)).toBe(true)
    await app.device.pass(60_000)
    expect(app.remote.attempts).toEqual([])
    expect(app.device.disk()).toBeNull()
  })

  it('waits for a merge that was on its way, asks nothing and does not repeat it', async () => {
    const { device, remote, hold } = start()
    let arrive = () => {}
    const send = vi.fn(() => new Promise<void>((resolve) => (arrive = resolve)))
    hold.register('merge', { ...remote.kind, final: true, send })
    hold.hold(merge())
    await device.pass(UNDO_HOLD_MS)
    hold.dispose()
    const next = device.open()
    next.register('merge', { ...remote.kind, final: true, send })
    expect(only(next).state).toBe('sending')
    arrive()
    await device.settle()
    expect(send).toHaveBeenCalledTimes(1)
    expect(next.getSnapshot()).toEqual([])
    expect(device.disk()).toBeNull()
  })

  it('asks for an answer that was on its way again, under the same id', async () => {
    const { device, remote, hold } = start()
    hold.register('answer', { ...remote.kind, send: () => new Promise(() => {}) })
    hold.hold(answer())
    await device.pass(UNDO_HOLD_MS)
    const { id } = only(hold)
    hold.dispose()
    const next = device.open()
    next.register('answer', remote.kind)
    await device.settle()
    expect(remote.done).toEqual([id])
  })

  it('the replaced hold writes nothing any more', async () => {
    const { device, remote, hold } = start()
    let fail = (_: Error) => {}
    hold.register('answer', {
      ...remote.kind,
      send: () => new Promise((_resolve, reject) => (fail = reject)),
    })
    hold.hold(answer())
    await device.pass(UNDO_HOLD_MS)
    hold.dispose()
    const next = device.open(false)
    next.register('answer', remote.kind)
    next.hold(answer('Answer: later', 'question-2'))
    const saved = device.disk()
    fail(new Error('Network request failed'))
    await device.settle()
    expect(device.disk()).toBe(saved)
  })

  it('a visit to another server in between counts as late', async () => {
    const app = start()
    app.hold.hold(merge())
    app.hold.dispose()
    app.device.open(true, { owner: 'server-b:member-1' }).dispose()
    const next = replace(app)
    expect(only(next).state).toBe('confirm')
  })
})
