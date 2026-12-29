import type { UndoHold } from './undo-hold'

/** The slice of React Native's `AppState` this uses. */
export interface HoldAppState {
  readonly currentState: string | null
  addEventListener(type: 'change', handler: (state: string) => void): { remove(): void }
}

/**
 * Connects the undo hold to the app being left (rule 3).
 *
 * The app closes its own live connection as soon as iOS says `inactive`, one step before
 * `background`. That is not being offline: a held send goes over HTTP. So the connection only
 * counts while the app is in front, and what was true then still holds when it is left. Read
 * otherwise, every held answer would wait on the phone until the app is opened again.
 */
export function followApp(
  hold: Pick<UndoHold, 'setOnline' | 'unsent' | 'sendAll'>,
  app: HoldAppState,
  /** Keeps the app running until the work is done. */
  withTime: (work: () => Promise<unknown>) => unknown,
  initiallyConnected: boolean,
): { connected(value: boolean): void; stop(): void } {
  let latest = initiallyConnected
  const follow = () => {
    if (app.currentState !== 'background' && app.currentState !== 'inactive') hold.setOnline(latest)
  }
  follow()
  const listening = app.addEventListener('change', (state) => {
    // `inactive` alone (Control Center, a call banner) is not leaving: the timers keep running.
    if (state === 'active') follow()
    else if (state === 'background' && hold.unsent().length > 0)
      void withTime(() => hold.sendAll(25_000))
  })
  return {
    connected: (value) => {
      latest = value
      follow()
    },
    stop: () => listening.remove(),
  }
}
