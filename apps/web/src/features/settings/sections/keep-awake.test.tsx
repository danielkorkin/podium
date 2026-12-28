import { DEFAULT_SETTINGS } from '@podium/runtime'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { KeepAwakeSection } from './keep-awake'

afterEach(cleanup)

const settingsWith = (keepAwake: Partial<typeof DEFAULT_SETTINGS.keepAwake>) => ({
  ...DEFAULT_SETTINGS,
  keepAwake: { ...DEFAULT_SETTINGS.keepAwake, ...keepAwake },
})
const group = (name: string) => screen.getByRole('group', { name }) as HTMLFieldSetElement

test('it starts off with its limits disabled, and turning it on changes only that', () => {
  const patch = vi.fn()
  render(<KeepAwakeSection settings={DEFAULT_SETTINGS} patch={patch} />)
  expect(group('Sleep limits').disabled).toBe(true)
  fireEvent.click(screen.getByRole('switch', { name: 'Keep Macs awake while agents work' }))
  expect(patch).toHaveBeenCalledExactlyOnceWith({
    keepAwake: { ...DEFAULT_SETTINGS.keepAwake, enabled: true },
  })
})

test('the charge limit applies only when battery use is allowed', () => {
  const view = render(
    <KeepAwakeSection settings={settingsWith({ enabled: true })} patch={vi.fn()} />,
  )
  expect(group('Battery limit').disabled).toBe(true)
  view.rerender(
    <KeepAwakeSection
      settings={settingsWith({ enabled: true, onBattery: true })}
      patch={vi.fn()}
    />,
  )
  expect(group('Battery limit').disabled).toBe(false)
})
