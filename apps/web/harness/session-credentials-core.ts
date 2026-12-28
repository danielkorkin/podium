// The settings-frame stubs, plus the session commands the exited bar's button reads
// (the "before" scene of the session credentials harness, epic Task 18).
export * from './settings-frame-core'

const noop = async () => {}
export const useCommands = () => ({
  machines: { rename: noop, setUpdateChannel: noop },
  sessions: { resume: noop, killSession: noop, stop: noop, hibernate: noop },
})

/** The `failed-start` scene: New task holds the failed start's text. */
const held = JSON.stringify({
  title: 'Fix the login form validation.',
  returnedFrom: '00000000-0000-4000-8000-000000000001',
  launchError: 'It failed.',
})
const device = {
  get: (key: string) => (key === 'podium.firstTaskActivation.draft' ? held : null),
  set: () => {},
  subscribe: () => () => {},
}
export const useDeviceState = () => device
export const useUiValue = () => null
