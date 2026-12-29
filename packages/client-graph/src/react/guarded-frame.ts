import { type RefObject, useEffect, useLayoutEffect, useMemo } from 'react'
import { FrameWatch, frameGuard } from '../frame-guard'

const useIsomorphicLayoutEffect = typeof document === 'undefined' ? useEffect : useLayoutEffect

export interface GuardedFrame {
  /**
   * `shown`: render the frame. `covered`: and a layer over it that calls `enter` on mouse down.
   * `secret` and `taken`: render no frame.
   */
  readonly state: 'shown' | 'covered' | 'secret' | 'taken'
  enter(): void
  /** Show a taken frame again, on the person's press. */
  show(): void
}

/**
 * Keep the page in `frame` from reading what is typed in Podium ({@link frameGuard}). Call it in an
 * observer. `load` names what the frame shows: another page, or a reload, starts afresh.
 */
export function useGuardedFrame(
  frame: RefObject<HTMLIFrameElement | null>,
  load: string,
): GuardedFrame {
  // biome-ignore lint/correctness/useExhaustiveDependencies: each load has a state of its own.
  const watch = useMemo(() => new FrameWatch(frameGuard, () => frame.current), [frame, load])
  useIsomorphicLayoutEffect(() => frameGuard.watch(watch), [watch])
  return {
    state: watch.taken
      ? 'taken'
      : frameGuard.secret
        ? 'secret'
        : frameGuard.typing
          ? 'covered'
          : 'shown',
    enter: () => watch.enter(),
    show: () => watch.show(),
  }
}

/** What stands where the frame was, for the person. */
export const FRAME_GONE = {
  secret: 'Closed while you type a password, so the page cannot read it.',
  taken: 'This page took the keyboard while you were typing, so Podium closed it.',
} as const
