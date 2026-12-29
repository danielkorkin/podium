import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { BootSplash } from './BootSplash'

it('says what is loading, with a bar only when the amount is known', () => {
  const view = render(<BootSplash />)
  expect(screen.getByText('Loading')).toBeTruthy()
  expect(screen.queryByRole('progressbar')).toBeNull()
  view.rerender(<BootSplash label="Loading workspace" detail="1 of 4 items" progress={0.25} />)
  expect(screen.getByText('1 of 4 items')).toBeTruthy()
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('25')
})
