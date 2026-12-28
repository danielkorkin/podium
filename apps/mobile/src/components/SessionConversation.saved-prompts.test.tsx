/** Saved prompts in the phone's chat box (POD-85), through the real composer, sheet and pool. */
import type { SessionView } from '@podium/client-core/session-values'
import { asRepoId, type SavedPromptWire, savedPromptId } from '@podium/model'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { createMobileTestReplica } from '../client/test-replica'
import { renderWithMobileStore } from '../client/test-support'

afterEach(cleanup)

vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Error: 'error' },
  impactAsync: vi.fn(async () => {}),
  notificationAsync: vi.fn(async () => {}),
}))
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 20, right: 0, bottom: 34, left: 0 }),
}))
vi.mock('../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }))
vi.mock('expo-blur', async () => {
  const { View } = await import('react-native')
  return { BlurView: (props: object) => <View {...props} /> }
})
vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: ReactNode }) => <>{children}</>,
}))
vi.mock('./LaunchPlaceholders', () => ({
  BootstrapCrossfade: ({ children }: { children: ReactNode }) => <>{children}</>,
  TranscriptSkeleton: () => null,
}))
vi.mock('./PullToRefreshBoundary', () => ({
  PullToRefreshBoundary: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock('./SessionLifecycle', () => ({ MobileSessionLifecycle: () => null }))
vi.mock('./TaskSheet', () => ({ TaskSheet: () => null }))
vi.mock('./ArtifactViewer', () => ({ ArtifactViewer: () => null }))
vi.mock('./TranscriptList', () => ({ TranscriptList: () => null }))
// The sheet's own slide is not under test: it is gone as soon as it is told to close.
vi.mock('./BottomSheet', async () => {
  const { useEffect } = await import('react')
  return {
    BottomSheet: (props: {
      visible: boolean
      onClose: () => void
      head?: ReactNode
      children?: ReactNode
      virtualizedContent?: (scroll: boolean) => ReactNode
    }) => {
      useEffect(() => {
        if (!props.visible) props.onClose()
      }, [props.visible])
      if (!props.visible) return null
      return (
        <>
          {props.head}
          {props.children}
          {props.virtualizedContent?.(true)}
        </>
      )
    },
  }
})

const { SessionConversation } = await import('./SessionConversation')

const session = {
  sessionId: 'sess-prompts',
  agentKind: 'claude-code',
  cwd: '/repo',
  status: 'live',
  title: 'Agent',
  agentState: { phase: 'idle', since: '2026-12-28T12:00:00.000Z' },
} as unknown as SessionView

const saved = (own: number, name: string, text: string, repoId: string | null = null) =>
  ({
    id: savedPromptId(
      repoId === null ? 'user:test' : null,
      `spr_00000000-0000-4000-8000-0000000000${String(own).padStart(2, '0')}`,
    ),
    repoId: repoId === null ? null : asRepoId(repoId),
    name,
    text,
    revision: 1,
    createdBy: 'user:test',
    updatedBy: 'user:test',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  }) as SavedPromptWire

async function open(prompts: SavedPromptWire[]) {
  const replica = createMobileTestReplica()
  replica.applySnapshot('sessions', [session as never])
  replica.applySnapshot('savedPrompts', prompts)
  replica.finishBootstrap()
  await renderWithMobileStore(<SessionConversation session={session} issue={undefined} />, {
    replica,
  })
  return waitFor(() => {
    const field = document.querySelector('textarea')
    if (!field) throw new Error('no composer yet')
    return field
  })
}
const button = (name: string | RegExp) => screen.findByRole('button', { name })
const selected = (field: HTMLTextAreaElement) =>
  field.value.slice(field.selectionStart, field.selectionEnd)

it('offers no control to a person with no prompt for this chat', async () => {
  await open([saved(1, 'Elsewhere', 'Not here', 'repo-elsewhere')])
  expect(screen.queryByRole('button', { name: 'Insert a saved prompt' })).toBeNull()
})

it('puts a picked prompt in the box and steps through its places by tapping their names', async () => {
  const field = await open([
    saved(1, 'Review', 'Review {{file}} for {{concern}}'),
    saved(2, 'Elsewhere', 'Not here', 'repo-elsewhere'),
  ])
  fireEvent.click(await button('Insert a saved prompt'))
  expect(screen.queryByText('Elsewhere')).toBeNull()
  fireEvent.click(await button('Review'))
  await waitFor(() => expect(field.value).toBe('Review {{file}} for {{concern}}'))
  expect(selected(field)).toBe('{{file}}')
  expect(document.activeElement).toBe(field)
  expect(screen.queryByText('Saved prompts')).toBeNull()

  fireEvent.click(await button('Fill in concern'))
  expect(selected(field)).toBe('{{concern}}')

  fireEvent.change(field, { target: { value: 'Review {{file}} for leaks' } })
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Fill in concern' })).toBeNull())
  fireEvent.change(field, { target: { value: 'Review a.ts for leaks' } })
  await waitFor(() => expect(screen.queryByTestId('composer-unfilled')).toBeNull())
})

it('puts it where the cursor was left, and keeps the rest', async () => {
  const field = await open([saved(1, 'Tests', 'run the tests')])
  fireEvent.change(field, { target: { value: 'First then stop' } })
  field.focus()
  field.setSelectionRange(5, 5)
  field.blur()
  fireEvent.click(await button('Insert a saved prompt'))
  fireEvent.click(await button('Tests'))
  await waitFor(() => expect(field.value).toBe('First run the tests then stop'))
})

it('searches names and texts once there are more than a few', async () => {
  await open(
    Array.from({ length: 8 }, (_, i) => saved(i, `Prompt ${i}`, i === 5 ? 'Find the leak' : 'x')),
  )
  fireEvent.click(await button('Insert a saved prompt'))
  fireEvent.change(await screen.findByLabelText('Search saved prompts'), {
    target: { value: 'LEAK' },
  })
  expect(screen.getByText('Prompt 5')).toBeTruthy()
  expect(screen.queryByText('Prompt 4')).toBeNull()
})
