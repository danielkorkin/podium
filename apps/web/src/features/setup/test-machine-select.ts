import { act, fireEvent, screen } from '@testing-library/react'

// Drives the repository picker's Machine dropdown the way a person does.

async function machineTrigger(): Promise<HTMLElement> {
  return await screen.findByRole('combobox', { name: 'Machine' })
}

/** The machine the closed dropdown shows. */
export async function chosenMachine(): Promise<string | undefined> {
  const value = (await machineTrigger()).querySelector('[data-slot="select-value"]')
  return value?.textContent ?? undefined
}

export async function openMachines(): Promise<HTMLElement[]> {
  const trigger = await machineTrigger()
  await act(async () => {
    fireEvent.click(trigger)
  })
  return await screen.findAllByRole('option')
}

export async function chooseMachine(name: string): Promise<void> {
  const options = await openMachines()
  const option = options.find((candidate) => candidate.textContent === name)
  if (!option) throw new Error(`no machine called ${name}`)
  await act(async () => {
    fireEvent.pointerDown(option)
    fireEvent.click(option)
  })
}
