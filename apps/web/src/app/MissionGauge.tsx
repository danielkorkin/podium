import type { DeckProgressPart, FullDeck } from '@podium/client-graph/mission-full-deck'
import { observer } from '@podium/client-graph/react'
import { needsYouCountLabel } from '@podium/model/browser'
import type { JSX } from 'react'

const taskNeeds = (count: number): string =>
  `${count} ${count === 1 ? 'task needs' : 'tasks need'} you`

/** The mission in one sentence, open or folded. It counts TASKS (the bell counts
 * agents), so the words say so. */
export function deckProgressSentence(full: FullDeck): string {
  const { progress, needsYouCount } = full
  return [
    `${progress.done} of ${progress.total} tasks done`,
    ...(progress.working ? [`${progress.working} working`] : []),
    ...(needsYouCount ? [taskNeeds(needsYouCount)] : []),
    ...(progress.blocked ? [`${progress.blocked} blocked`] : []),
    ...(progress['to-do'] ? [`${progress['to-do']} to do`] : []),
  ].join(', ')
}

/** How many tasks need you, as a label that cannot be read as the bell's number. */
export const deckNeedsLabel = taskNeeds

/**
 * One bar and one line of counts: how far the mission is, and what holds it up.
 * "Need you" is the shared list's number, so it is the one the filter and the
 * folded strip show; every other part is a share of the bar.
 */
export const MissionGauge = observer(function MissionGauge({
  full,
}: {
  full: FullDeck
}): JSX.Element {
  const { progress, needsYouCount, needsYouFailed, computing } = full
  const parts: readonly DeckProgressPart[] = [
    'done',
    'working',
    'failed',
    'needs-you',
    'blocked',
    'to-do',
  ]
  const words = [
    ['done', progress.done, 'done'],
    ['working', progress.working, 'working'],
    [needsYouFailed ? 'failed' : 'needs-you', needsYouCount, null],
    ['blocked', progress.blocked, 'blocked'],
    ['to-do', progress['to-do'], 'to do'],
  ] as const
  const sentence = deckProgressSentence(full)
  return (
    <div className="deck-progress" data-testid="mission-gauge" data-working={computing}>
      <div className="deck-progress-bar" role="img" aria-label={sentence} title={sentence}>
        <span className="deck-progress-track" data-testid="mission-gauge-track" aria-hidden="true">
          {parts
            .filter((part) => progress[part] > 0)
            .map((part) => (
              <span
                key={part}
                className="deck-progress-segment"
                data-testid="mission-gauge-band"
                data-s={part}
                style={{ flexGrow: progress[part] }}
              />
            ))}
        </span>
      </div>
      <div className="deck-progress-counts" data-testid="mission-gauge-counts" aria-hidden="true">
        {words
          .filter(([, count]) => count > 0)
          .map(([part, count, word]) => (
            <span key={part} className="deck-progress-count" data-s={part}>
              {word === null ? (
                needsYouCountLabel(count)
              ) : (
                <>
                  <b>{count}</b> {word}
                </>
              )}
            </span>
          ))}
      </div>
    </div>
  )
})
