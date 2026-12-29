import type { JSX, ReactElement } from 'react'
import { Hint } from '@/components/ui/hint'

/** The one-letter mark of what happened to a file. It is read out as the word it stands for. */
export function FileLetter({
  letter,
  word,
  className,
}: {
  letter: string
  word: string
  className: string
}): JSX.Element {
  return (
    <span className={className}>
      <span aria-hidden="true">{letter}</span>
      <span className="sr-only">{word}, </span>
    </span>
  )
}

/** A file row's hint, on hover and on keyboard focus: the word for its letter, then its path. */
export function FileHint({
  word,
  path,
  from,
  children,
}: {
  word: string
  path: string
  from?: string | undefined
  children: ReactElement
}): JSX.Element {
  return (
    <Hint
      side="left"
      label={
        <span className="flex flex-col gap-0.5">
          <span className="first-letter:uppercase">{word}</span>
          <span className="font-mono [overflow-wrap:anywhere]">{path}</span>
          {from && <span className="font-mono [overflow-wrap:anywhere]">was {from}</span>}
        </span>
      }
    >
      {children}
    </Hint>
  )
}
