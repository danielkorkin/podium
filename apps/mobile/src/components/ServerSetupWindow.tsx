import type { ReactNode } from 'react'
import { ActivityModal } from './ActivityModal'

/** Server setup over the whole app. Android stacks one dialog on another; iOS has its own file. */
export function ServerSetupWindow({
  children,
  onRequestClose,
}: {
  children: ReactNode
  onRequestClose(): void
}) {
  return (
    <ActivityModal visible presentationStyle="fullScreen" onRequestClose={onRequestClose}>
      {children}
    </ActivityModal>
  )
}
