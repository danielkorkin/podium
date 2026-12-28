import type { JSX } from 'react'
import type { DiffRow } from './diff-model'

/** The lines of a parsed diff. They sit in a `.diff-scroll`. */
export function DiffLines({ rows }: { rows: readonly DiffRow[] }): JSX.Element {
  return (
    <div className="diff-lines">
      {rows.map((row, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a static parsed list
        <Row key={i} row={row} />
      ))}
    </div>
  )
}

function Row({ row }: { row: DiffRow }): JSX.Element {
  if (row.kind === 'hunk')
    return (
      <div className="diff-row diff-row-hunk">
        <span className="diff-hunk-inner">
          <span className="diff-hunk-span">{row.text}</span>
          {row.context && <span className="diff-hunk-context">{row.context}</span>}
        </span>
      </div>
    )
  if (row.kind === 'note')
    return (
      <div className="diff-row diff-row-note">
        <span className="diff-note-text">{row.text}</span>
      </div>
    )
  return (
    <div className={`diff-row diff-row-${row.kind}`}>
      <span className="diff-num">{row.oldNo ?? ''}</span>
      <span className="diff-num">{row.newNo ?? ''}</span>
      <span className="diff-sign">{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '}</span>
      <span className="diff-code">{row.text === '' ? ' ' : row.text}</span>
    </div>
  )
}
