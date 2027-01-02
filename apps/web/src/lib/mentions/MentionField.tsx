import {
  Annotation,
  EditorSelection,
  EditorState,
  Prec,
  type Range,
  StateEffect,
  StateField,
  Transaction,
} from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  placeholder as placeholderText,
  WidgetType,
} from '@codemirror/view'
import { findPromptMentions, type Mention, type MentionToken } from '@podium/model/browser'
import { anyRefMatcher } from '@podium/protocol'
import { minimalSetup } from 'codemirror'
import type { JSX, Ref } from 'react'
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react'
import { cn } from '@/lib/utils'
import { MentionMenu, type MenuAnchor } from './MentionMenu'
import { mentionChip, type RefFacts } from './mention-chip'
import type { MentionOption } from './mention-options'

/**
 * A PROMPT FIELD WHOSE MENTIONS ARE CHIPS (POD-280).
 *
 * The text is the whole state: a mention is its link (`@podium/model` mentions), a task or session
 * its ref, and the chip only how the editor draws it. So the draft, undo, copy and paste carry
 * mentions without a second store that could disagree with the words.
 *
 * It is a CodeMirror view because a textarea cannot hold a chip: an overlay behind one has to
 * match its text glyph for glyph, and a chip is not as wide as the text it stands for. A chip is
 * one unit to the caret, to Backspace and to a selection.
 */
export interface MentionFieldHandle {
  focus(): void
  focusEnd(): void
  text(): string
  /** Where the caret is, in the text. */
  caret(): number
  readonly dom: HTMLElement | null
}

/** A chip that was clicked, or a model chip just put in, whose own choices are open. */
export interface ChipTarget extends MentionToken {
  /** Put `text` in its place; empty takes it out. */
  replace(text: string): void
}

type OpenMenu =
  | { readonly kind: 'at'; readonly from: number; readonly to: number; readonly query: string }
  | { readonly kind: 'chip'; readonly from: number; readonly to: number }

export interface MentionFieldProps {
  ref?: Ref<MentionFieldHandle>
  label: string
  value: string
  onChange: (text: string) => void
  /** Looks at an edit before it lands, and may put another text in its place. */
  intercept?: (text: string, caret: number) => { text: string; caret: number } | null
  /** What is typed after an open `@`; null when none is. */
  onQuery: (query: string | null) => void
  options: (query: string) => readonly MentionOption[]
  chipOptions: (chip: ChipTarget) => readonly MentionOption[]
  /** What the refs in the text name. Only a known one becomes a chip. */
  refs: ReadonlyMap<string, RefFacts>
  /** Where the mentions that set this launch start. */
  applied: readonly number[]
  placeholder?: string
  disabled?: boolean
  hidden?: boolean
  className?: string
}

interface Drawing {
  readonly refs: ReadonlyMap<string, RefFacts>
  readonly applied: ReadonlySet<number>
}

const redraw = StateEffect.define<Drawing>()
/** The word at the caret is finished: the field lost focus. */
const settle = StateEffect.define<null>()
/** A change that came from the draft, which already has it. */
const fromDraft = Annotation.define<boolean>()

class ChipWidget extends WidgetType {
  constructor(
    private readonly label: string,
    private readonly of: Mention | RefFacts,
    private readonly applied: boolean,
    private readonly title: string,
  ) {
    super()
  }
  override eq(other: ChipWidget): boolean {
    return (
      this.label === other.label &&
      this.applied === other.applied &&
      this.title === other.title &&
      JSON.stringify(this.of) === JSON.stringify(other.of)
    )
  }
  toDOM(): HTMLElement {
    return mentionChip(this.label, this.of, { applied: this.applied, title: this.title })
  }
  override ignoreEvent(): boolean {
    return false
  }
}

const TITLES: Record<Mention['kind'], readonly [applied: string, named: string]> = {
  model: ['Runs this task', 'Named for the agent to use'],
  agent: ['Runs this task', 'Named for the agent to use'],
  effort: ['Set for this task', 'Named for the agent'],
  priority: ["This task's priority", 'Named for the agent'],
  branch: ['', 'Git branch'],
}

interface Drawn {
  readonly drawing: Drawing
  /** The last thing that happened was typing: the word at the caret is not done yet. */
  readonly typing: boolean
  readonly decorations: DecorationSet
  readonly atoms: DecorationSet
}

function draw(state: EditorState, drawing: Drawing, typing: boolean): Drawn {
  const text = state.doc.toString()
  const all: Range<Decoration>[] = []
  const atoms: Range<Decoration>[] = []
  const links = findPromptMentions(text)
  const { head, empty } = state.selection.main
  for (const { start, end, label, mention } of links) {
    const applied = drawing.applied.has(start)
    const chip = Decoration.replace({
      widget: new ChipWidget(label, mention, applied, TITLES[mention.kind][applied ? 0 : 1]),
    }).range(start, end)
    all.push(chip)
    atoms.push(chip)
  }
  const inLink = (at: number): boolean => links.some(({ start, end }) => at >= start && at < end)
  for (const match of text.matchAll(anyRefMatcher())) {
    const facts = drawing.refs.get(match[0])
    const start = match.index
    const end = start + match[0].length
    if (!facts || inLink(start)) continue
    // Still being typed: `POD-1` may become `POD-12`.
    if (typing && empty && head === end) {
      all.push(Decoration.mark({ class: 'mention-typing' }).range(start, end))
      continue
    }
    const title = facts.title ?? match[0]
    const label = facts.title ? `${match[0]} ${shorten(facts.title)}` : match[0]
    const chip = Decoration.replace({
      widget: new ChipWidget(label, facts, false, title),
    }).range(start, end)
    all.push(chip)
    atoms.push(chip)
  }
  // `**words**` reads bold, and shows its marks only while the caret is in it.
  for (const match of text.matchAll(/\*\*(?=\S)([^*\n]+?)(?<=\S)\*\*/g)) {
    const start = match.index
    const end = start + match[0].length
    all.push(Decoration.mark({ class: 'mention-bold' }).range(start, end))
    const { from, to } = state.selection.main
    if (to < start || from > end) {
      all.push(Decoration.replace({}).range(start, start + 2))
      all.push(Decoration.replace({}).range(end - 2, end))
    }
  }
  return {
    drawing,
    typing,
    decorations: Decoration.set(all, true),
    atoms: Decoration.set(atoms, true),
  }
}

const shorten = (title: string): string =>
  title.length > 36 ? `${title.slice(0, 35).trimEnd()}…` : title

const drawn = StateField.define<Drawn>({
  create: (state) => draw(state, { refs: new Map(), applied: new Set() }, false),
  update(value, transaction) {
    let { drawing, typing } = value
    if (transaction.docChanged) {
      typing = transaction.isUserEvent('input.type')
      // The marks move with the text until the draft says them again.
      const applied = [...drawing.applied].map((at) => transaction.changes.mapPos(at, 1))
      drawing = { refs: drawing.refs, applied: new Set(applied) }
    } else if (transaction.selection) typing = false
    for (const effect of transaction.effects) {
      if (effect.is(redraw)) drawing = effect.value
      if (effect.is(settle)) typing = false
    }
    if (drawing === value.drawing && typing === value.typing && !transaction.selection) return value
    return draw(transaction.state, drawing, typing)
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.decorations),
    EditorView.atomicRanges.of((view) => view.state.field(field).atoms),
  ],
})

/**
 * The `@…` being typed at the caret. It starts a word, and may hold spaces (`@opus 5.5 high`):
 * names have them, and the menu closes by itself once nothing matches.
 */
export function readMentionQuery(
  text: string,
  caret: number,
): { from: number; to: number; query: string } | null {
  const line = text.slice(text.lastIndexOf('\n', caret - 1) + 1, caret)
  const match = /(?:^|[\s([{"'])@((?:[^\s@()[\]]+(?: [^\s@()[\]]+){0,4} ?)?)$/.exec(line)
  if (!match) return null
  const query = match[1] ?? ''
  return { from: caret - query.length - 1, to: caret, query }
}

const NO_OPTIONS: readonly MentionOption[] = []

const normal = (text: string): string => text.replace(/\r\n?/g, '\n')

/** Where a menu stands; an editor that is not laid out yet answers with its own box. */
function anchorAt(view: EditorView, at: number): MenuAnchor {
  try {
    const box = view.coordsAtPos(at, 1) ?? view.coordsAtPos(at, -1)
    if (box) return { left: box.left, top: box.top, bottom: box.bottom }
  } catch {
    // Not measured yet.
  }
  const box = view.dom.getBoundingClientRect()
  return { left: box.left, top: box.top, bottom: box.bottom }
}

export function MentionField({ ref, ...props }: MentionFieldProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  // A key can arrive before the render of the one typed before it. So the menu is read from
  // here, never from the last render: Enter must take the row for the words as they stand.
  const now = useRef<{ menu: OpenMenu | null; activeId: string | null }>({
    menu: null,
    activeId: null,
  })
  const [, redrawMenu] = useReducer((count: number) => count + 1, 0)
  const setMenu = (menu: OpenMenu | null): void => {
    if (menu === null && now.current.menu === null) return
    now.current = { menu, activeId: null }
    redrawMenu()
  }
  const setActiveId = (activeId: string | null): void => {
    now.current = { ...now.current, activeId }
    redrawMenu()
  }
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
  // The `@` Escape closed: it stays closed until the caret leaves it.
  const dismissed = useRef<number | null>(null)
  // The caret right after a chip's own space: punctuation typed there takes the space's place.
  const spaced = useRef<number | null>(null)

  const replaceRange = (from: number, to: number, insert: string): void => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      changes: { from, to, insert },
      selection: EditorSelection.cursor(from + insert.length),
      userEvent: 'input.complete',
      scrollIntoView: true,
    })
    view.focus()
  }

  const chipAt = (from: number): ChipTarget | null => {
    const view = viewRef.current
    if (!view) return null
    const text = view.state.doc.toString()
    const token = findPromptMentions(text).find(({ start }) => start === from)
    if (!token) return null
    return {
      ...token,
      replace: (next) => {
        // Taking one out takes the space it stood in with it.
        const gap =
          next === '' && /^ /.test(text.slice(token.end)) && /(^|\s)$/.test(text.slice(0, from))
        replaceRange(token.start, token.end + (gap ? 1 : 0), next)
        setMenu(null)
      },
    }
  }

  const readMenu = () => {
    const { menu, activeId } = now.current
    const target = menu?.kind === 'chip' ? chipAt(menu.from) : null
    const options: readonly MentionOption[] =
      menu?.kind === 'at'
        ? props.options(menu.query)
        : target
          ? props.chipOptions(target)
          : NO_OPTIONS
    const active =
      options.find(({ id }) => id === activeId) ??
      options.find(({ current }) => current) ??
      options[0]
    return { menu, options, active, open: active !== undefined && !props.disabled }
  }

  const choose = (option: MentionOption): void => {
    const view = viewRef.current
    const { menu } = now.current
    if (!menu || !view) return
    if (option.run) {
      setMenu(null)
      option.run()
      view.focus()
      return
    }
    const insert = option.insert ?? ''
    if (menu.kind === 'chip') {
      const after = view.state.doc.sliceString(menu.to, menu.to + 1) === ' ' ? 1 : 0
      view.dispatch({
        changes: { from: menu.from, to: menu.to, insert },
        selection: EditorSelection.cursor(menu.from + insert.length + after),
        userEvent: 'input.complete',
      })
      spaced.current = after ? menu.from + insert.length + after : null
      setMenu(null)
      view.focus()
      return
    }
    const rest = view.state.doc.sliceString(menu.to, menu.to + 1)
    const space = /^[\s,.;:!?)]/.test(rest) ? '' : ' '
    replaceRange(menu.from, menu.to, insert + space)
    spaced.current = space ? menu.from + insert.length + 1 : null
    // A model is usually named with its thinking level: offer the levels at once.
    setMenu(
      option.mark?.kind === 'model' && option.mark.effort === undefined
        ? { kind: 'chip', from: menu.from, to: menu.from + insert.length }
        : null,
    )
  }

  /** True when the key was the menu's. */
  const onMenuKey = (key: 'next' | 'previous' | 'pick' | 'close'): boolean => {
    const { menu, options, active, open } = readMenu()
    if (!open || !menu) return false
    if (key === 'close') {
      if (menu.kind === 'at') dismissed.current = menu.from
      setMenu(null)
    } else if (key === 'pick') {
      if (active) choose(active)
    } else {
      const at = options.findIndex(({ id }) => id === active?.id)
      const step = key === 'next' ? 1 : -1
      setActiveId(options[(at + step + options.length) % options.length]?.id ?? null)
    }
    return true
  }

  // The view is made once; what it calls is always this render's.
  const live = useRef({ ...props, onMenuKey })
  live.current = { ...props, onMenuKey }

  const syncMenu = (view: EditorView): void => {
    const { head, empty } = view.state.selection.main
    const found = empty ? readMentionQuery(view.state.doc.toString(), head) : null
    if (!found) dismissed.current = null
    const next = found && dismissed.current !== found.from ? found : null
    setMenu(next ? { kind: 'at', ...next } : null)
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: one view per mount; later values arrive through `live` and the effects below
  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    const key = (name: Parameters<typeof onMenuKey>[0]) => () => live.current.onMenuKey(name)
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: normal(live.current.value),
        extensions: [
          Prec.highest(
            keymap.of([
              { key: 'ArrowDown', run: key('next') },
              { key: 'ArrowUp', run: key('previous') },
              { key: 'Enter', run: key('pick') },
              { key: 'Tab', run: key('pick') },
              { key: 'Escape', run: key('close'), stopPropagation: true },
              // The box around it starts the task on these; here they must not break a line.
              { key: 'Mod-Enter', run: () => true },
              { key: 'Ctrl-Enter', run: () => true },
            ]),
          ),
          minimalSetup,
          drawn,
          EditorView.lineWrapping,
          placeholderText(live.current.placeholder ?? ''),
          EditorView.contentAttributes.of(() => ({
            'aria-label': live.current.label,
            'aria-multiline': 'true',
            spellcheck: 'true',
            autocorrect: 'on',
            autocapitalize: 'sentences',
            ...(live.current.disabled ? { 'aria-disabled': 'true' } : {}),
          })),
          EditorView.editable.of(!live.current.disabled),
          EditorState.transactionFilter.of((transaction) => {
            if (!transaction.docChanged || transaction.annotation(fromDraft)) return transaction
            // Before it lands, so what is taken out never enters the undo history either.
            const taken = live.current.intercept?.(
              transaction.newDoc.toString(),
              transaction.newSelection.main.head,
            )
            if (!taken) return transaction
            return {
              changes: { from: 0, to: transaction.startState.doc.length, insert: taken.text },
              selection: { anchor: Math.min(taken.caret, taken.text.length) },
              annotations: Transaction.userEvent.of('input'),
            }
          }),
          EditorView.inputHandler.of((editor, from, to, text) => {
            if (from !== to || from !== spaced.current || !/^[,.;:!?)]$/.test(text)) return false
            editor.dispatch({
              changes: { from: from - 1, to, insert: text },
              selection: EditorSelection.cursor(from),
              userEvent: 'input.type',
            })
            return true
          }),
          EditorView.domEventHandlers({
            mousedown(event, editor) {
              const chip = (event.target as Element | null)?.closest?.<HTMLElement>('.mention-chip')
              if (!chip || event.button !== 0 || live.current.disabled) return false
              event.preventDefault()
              const at = editor.posAtDOM(chip)
              const token = findPromptMentions(editor.state.doc.toString()).find(
                ({ start }) => start === at,
              )
              let end = token?.end ?? at
              editor.state.field(drawn).atoms.between(at, at, (from, to) => {
                if (from === at) end = to
              })
              editor.focus()
              editor.dispatch({ selection: EditorSelection.cursor(end) })
              setMenu(token ? { kind: 'chip', from: token.start, to: token.end } : null)
              return true
            },
            blur() {
              setMenu(null)
              queueMicrotask(() => viewRef.current?.dispatch({ effects: settle.of(null) }))
              return false
            },
            // A file is the screen's to take; the editor would type its bytes in.
            drop: (event) => Boolean(event.dataTransfer?.files.length),
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged || update.selectionSet) {
              spaced.current = null
              syncMenu(update.view)
            }
            if (update.docChanged && !update.transactions.some((tr) => tr.annotation(fromDraft)))
              live.current.onChange(update.state.doc.toString())
          }),
        ],
      }),
    })
    viewRef.current = view
    return () => {
      viewRef.current = null
      view.destroy()
    }
  }, [props.disabled])

  // The draft is the owner: a reset or another writer's text comes in here. The field's own
  // edits are already in it, so typing never reaches the dispatch.
  const { value } = props
  useLayoutEffect(() => {
    const view = viewRef.current
    const text = normal(value)
    if (!view || view.state.doc.toString() === text) return
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: Math.min(view.state.selection.main.head, text.length) },
      annotations: fromDraft.of(true),
    })
  }, [value])

  const { refs, applied } = props
  const appliedKey = applied.join()
  const drawing = useMemo<Drawing>(
    () => ({ refs, applied: new Set(appliedKey ? appliedKey.split(',').map(Number) : []) }),
    [refs, appliedKey],
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: a view remade by `disabled` needs its drawing again
  useLayoutEffect(() => {
    viewRef.current?.dispatch({ effects: redraw.of(drawing) })
  }, [drawing, props.disabled])

  const { menu, options, active, open } = readMenu()
  const query = menu?.kind === 'at' ? menu.query : null
  const { onQuery } = props
  useEffect(() => onQuery(query), [onQuery, query])

  const at = menu?.from
  useLayoutEffect(() => {
    if (!open || at === undefined) return
    const place = (): void => {
      const view = viewRef.current
      if (view) setAnchor(anchorAt(view, at))
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open, at])

  // The open menu is the field's popup, and its highlighted row what the keys act on.
  const activeRow = open ? active?.id : undefined
  useLayoutEffect(() => {
    const content = viewRef.current?.contentDOM
    if (!content) return
    if (activeRow === undefined) {
      content.removeAttribute('aria-activedescendant')
      content.removeAttribute('aria-controls')
    } else {
      content.setAttribute('aria-controls', 'mention-menu')
      content.setAttribute('aria-activedescendant', `mention-${activeRow}`)
    }
  }, [activeRow])

  useImperativeHandle(
    ref,
    (): MentionFieldHandle => ({
      focus: () => viewRef.current?.focus(),
      focusEnd: () => {
        const view = viewRef.current
        if (!view) return
        view.focus()
        view.dispatch({
          selection: EditorSelection.cursor(view.state.doc.length),
          scrollIntoView: true,
        })
      },
      text: () => viewRef.current?.state.doc.toString() ?? '',
      caret: () => viewRef.current?.state.selection.main.head ?? 0,
      get dom() {
        return hostRef.current
      },
    }),
    [],
  )

  return (
    <>
      <div
        ref={hostRef}
        className={cn('mention-field', props.className)}
        data-disabled={props.disabled || undefined}
        data-ghosted={props.hidden || undefined}
        aria-hidden={props.hidden || undefined}
      />
      {open && menu && anchor && active && (
        <MentionMenu
          anchor={anchor}
          options={options}
          activeId={active.id}
          label={menu.kind === 'at' ? 'Mention' : 'Change this mention'}
          onHover={setActiveId}
          onPick={choose}
        />
      )}
    </>
  )
}
