/**
 * THE CLAUDE CODE HOOK/SCREEN STATE RULES (POD-4472): the screen classifier
 * and the causal prompt-hook fingerprint for this harness (spec §4: "screen
 * and hook-derived agent state, causal fingerprints").
 *
 * The install layout and payload translation live in `./instrumentation.js`;
 * the state provider beside it (`./state-provider.js`) delegates to both. Rule
 * ownership stays here: content blocks, tool-result exclusion and injected
 * context stripping remain owned by the fingerprint, and the copy-sensitive
 * screen recognition by the classifier.
 */
import { createHash } from 'node:crypto'
import {
  type AgentScreenObservation,
  type AgentStateEvent,
  type PlanScreen,
  type PlanWorkMode,
  withStateChannel,
} from '../../agent-state/types.js'

export function promptText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null
  if (typeof value !== 'object' || value === null) return null
  const block = value as Record<string, unknown>
  if (block.type === 'tool_result') return null
  if (block.type === 'text' && typeof block.text === 'string') return block.text.trim() || null
  return null
}

export function isInterruptMarker(text: string): boolean {
  return /^\[Request interrupted by user(?: for tool use)?\]$/i.test(text.trim())
}

export function stripInjectedContext(text: string): string {
  return text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
}
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  return `{${Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
    .join(',')}}`
}

export function fingerprintPromptPayload(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex')
}

export function claudePromptHookFingerprint(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null
  const p = payload as Record<string, unknown>
  const prompt = p.prompt ?? p.message ?? p.content
  if (prompt === undefined) return null
  if (typeof prompt === 'string') {
    const raw = prompt.trim()
    if (!raw) return null
    return fingerprintPromptPayload(stripInjectedContext(raw) || raw)
  }
  if (Array.isArray(prompt)) {
    const rawTexts = prompt.map(promptText).filter((value): value is string => value !== null)
    const visibleTexts = rawTexts.map(stripInjectedContext).filter(Boolean)
    const texts = visibleTexts.length > 0 ? visibleTexts : rawTexts
    return texts.length > 0 ? fingerprintPromptPayload(texts.join('\n')) : null
  }
  return fingerprintPromptPayload(prompt)
}
// ---------------------------------------------------------------------------
// Screen rules, moved from agent-state/claude-screen.ts (POD-4472).
// ---------------------------------------------------------------------------

/** What a person reads for Claude Code's auto-mode default offer. */
export const CLAUDE_AUTO_MODE_PROMPT = 'Make auto mode your default permission mode?'
/** Stable warning emitted when inherited child-session controls disable history. */
export const CLAUDE_TRANSCRIPT_DISABLED = 'Transcript saving is off'
const CLAUDE_LOGIN_SUCCESS_SIGNALS = ['Login successful', 'Authentication successful'] as const

/** The dialog's question, current copy first (2.1.281), then the older one (2.1.231, POD-2843). */
const AUTO_MODE_QUESTIONS = [
  'Make auto mode your default permission mode?',
  'Set up auto mode for your environment?',
] as const
/** Its accept rows. A menu row is a line of its own, which is what keeps a
 *  transcript that merely quotes the labels from matching. */
const AUTO_MODE_ACCEPT_ROW = /^(?:❯ )?(?:\d+\. )?Yes, set auto mode as my default permission mode$/
const AUTO_MODE_ACCEPT_ROW_LEGACY = /^(?:❯ )?(?:\d+\. )?Set it up$/

function plainScreen(lines: readonly string[]): string {
  // `lines` already come from the daemon's VT buffer, so escape sequences have
  // been interpreted. Joining with spaces also handles a title that wraps at a
  // narrow terminal width without making the classifier depend on columns.
  return lines.join(' ').replace(/\s+/g, ' ').trim()
}

function screenLines(lines: readonly string[]): string[] {
  return lines.map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

/**
 * Claude Code's auto-mode default offer. It blocks the session before any hook
 * fires for the choice, so the screen is the only channel that can see it. It
 * is reported as a wait WITHOUT options on purpose: 2.1.281 draws the menu
 * unnumbered (hideIndexes), and a real pty proves a digit key does not move
 * it — the cursor stays on its row and the dialog stays up. An option list
 * here would become Chat buttons that type a digit and do nothing while the
 * driver reports the answer typed. It is answered in the terminal (arrows +
 * Enter) and never by Podium.
 */
function autoModeVisible(text: string, visibleLines: readonly string[]): boolean {
  return (
    AUTO_MODE_QUESTIONS.some((question) => text.includes(question)) &&
    visibleLines.some(
      (line) => AUTO_MODE_ACCEPT_ROW.test(line) || AUTO_MODE_ACCEPT_ROW_LEGACY.test(line),
    )
  )
}

/** What a person reads for Claude Code's first-run folder-trust dialog. */
export const CLAUDE_FOLDER_TRUST_SUMMARY = 'Claude Code asks whether you trust this folder'
/** The dialog's question, current copy first (2.1.358, 2.1.280), then the older one. */
const FOLDER_TRUST_QUESTIONS = [
  'Trust this folder?',
  'Is this a project you created or one you trust?',
  'Do you trust the files in this folder?',
] as const
/** Its accept rows. A menu row is a line of its own, which is what keeps a
 *  transcript that merely quotes the labels from matching. */
const FOLDER_TRUST_ACCEPT_ROW = /^(?:❯ )?(?:\d+\. )?Yes, (?:I trust this folder|proceed)$/

/**
 * Claude Code's first-run folder-trust dialog (POD-4632). It blocks the session
 * before any hook fires or any transcript exists, so the screen is the only
 * channel that can see it. It is reported as a wait WITHOUT options on purpose:
 * trust is the user's security decision, and 2.1.280 draws the menu unnumbered,
 * so a digit typed from Chat would not move it. The ask reads "answer in the
 * terminal", which is the truth.
 */
function folderTrustVisible(text: string, visibleLines: readonly string[]): boolean {
  return (
    FOLDER_TRUST_QUESTIONS.some((question) => text.includes(question)) &&
    visibleLines.some((line) => FOLDER_TRUST_ACCEPT_ROW.test(line))
  )
}

/** What a person reads for Claude Code's API key question. */
export const CLAUDE_API_KEY_SUMMARY = 'Claude Code asks whether to use the API key it was given'
const API_KEY_TITLE = 'Detected a custom API key in your environment'
const API_KEY_QUESTION = 'Do you want to use this API key?'
const API_KEY_ACCEPT_ROW = /^(?:❯ )?(?:\d+\. )?Yes$/

/**
 * Claude Code's question about an environment API key it has no answer for
 * (POD-57), asked before any hook or transcript exists. Its cursor starts on
 * "No (recommended)", so a typed message's Enter refuses the key for good. A
 * key delivered by Podium is approved before the start (./posture.ts); this
 * covers the rest: a key from the person's own environment, or a state file
 * Podium could not edit. A wait WITHOUT options: 2.1.358 draws the menu
 * unnumbered. It is answered in the terminal.
 */
function apiKeyVisible(text: string, visibleLines: readonly string[]): boolean {
  return (
    text.includes(API_KEY_TITLE) &&
    text.includes(API_KEY_QUESTION) &&
    visibleLines.some((line) => API_KEY_ACCEPT_ROW.test(line))
  )
}

/**
 * The menu Claude Code opens on a used-up plan when it does not wait for the reset by itself
 * (2.1.358): stop, wait, switch to usage credits, upgrade. Text typed there is dropped and its
 * Enter picks the first row, so a message sent to the session is lost; a lone digit picks that row,
 * the paid ones included. Its title alone is too common a sentence, so its first row and its key
 * hint must be lines of their own as well.
 */
const LIMIT_MENU_LINES = [
  /^What do you want to do\?$/,
  /^(?:❯ )?(?:\d+\. )?Stop and wait for limit to reset$/,
  /^enter to confirm · esc to cancel$/i,
] as const

function limitMenuVisible(visibleLines: readonly string[]): boolean {
  return LIMIT_MENU_LINES.every((pattern) => visibleLines.some((line) => pattern.test(line)))
}

/** What a person reads when Claude Code asks how to resume a conversation. */
export const CLAUDE_RESUME_SUMMARY =
  'Claude Code asks how to resume this conversation: in full or from a summary'
/** Both rows of each resume question, a line of their own as above. The label's
 *  end is left open: 2.1.358 writes "(instant, recommended)" after the first. */
const RESUME_QUESTION_ROWS = [
  [/^(?:❯ )?(?:\d+\. )?Resume from summary\b/, /^(?:❯ )?(?:\d+\. )?Resume full session as-is$/],
  [/^(?:❯ )?(?:\d+\. )?Resume$/, /^(?:❯ )?(?:\d+\. )?Start a new conversation\b/],
] as const

/**
 * Claude Code's questions on resuming a long conversation after a break
 * (POD-9245). The first row compacts the conversation, so a message typed into
 * it is lost and its Enter runs `/compact`. No hook fires for it. Reported
 * WITHOUT options, like the dialogs above: which way to go is the person's
 * choice, made in the terminal.
 */
function resumeQuestionVisible(visibleLines: readonly string[]): boolean {
  return RESUME_QUESTION_ROWS.some((rows) =>
    rows.every((row) => visibleLines.some((line) => row.test(line))),
  )
}

/**
 * ANY DIALOG IN PLACE OF THE INPUT BOX (POD-9245), known wording or not: no
 * input box, but a menu cursor on a row, under a full-width rule or with the
 * dialogs' key hint. A message typed now would be swallowed and its Enter would
 * pick a row. A missing box alone proves nothing: the screen may be half painted.
 */
const MENU_CURSOR_ROW = /^❯ \S/u
const DIALOG_KEY_HINT = /\benter to confirm\b|\besc to (?:cancel|exit)\b/i

function dialogVisible(visibleLines: readonly string[]): boolean {
  const rule = visibleLines.findLastIndex((line) => INPUT_BOX_RULE.test(line))
  const below = visibleLines.slice(rule + 1)
  if (!below.some((line) => MENU_CURSOR_ROW.test(line))) return false
  return rule !== -1 || below.some((line) => DIALOG_KEY_HINT.test(line))
}

/**
 * Claude's own marks that a turn is running, measured on 2.1.280 (POD-4633): the
 * footer's "esc to interrupt" hint, and the spinner row ("✽ Precipitating… (3s ·
 * thinking)"). Each covers the other's gap — a draft in the input box drops the
 * hint while the spinner stays, and streamed text replaces the spinner while the
 * hint stays. A finished turn's row reads "✻ Churned for 3s · done", with no
 * ellipsis, and an interrupted one "⎿ Interrupted · What should Claude do instead?".
 */
const TURN_RUNNING_HINT = 'esc to interrupt'
const TURN_SPINNER_ROW = /^\S [A-Z][a-z]+…(?: |$)/u

function turnRunningVisible(visibleLines: readonly string[]): boolean {
  return visibleLines.some(
    (line) => line.includes(TURN_RUNNING_HINT) || TURN_SPINNER_ROW.test(line),
  )
}

/**
 * Claude's input box as 2.1.280 draws it (POD-4651): the rows between the
 * screen's last two full-width rules, the first starting with the "❯" prompt
 * mark, wrapped rows indented under it. Anything else between those rules — a
 * dialog, a menu — is not a box. Its empty-box hint is not a draft.
 *
 * NOR IS A PROMPT SUGGESTION (POD-9033). With suggestions on (the live flag
 * `tengu_prompt_suggestion`), 2.1.351 draws a predicted next prompt in the
 * empty box after a turn, in dim cells, and draws it again when a draft is
 * erased; read as plain text it is a draft nobody typed. Measured
 * (docs/measurements/pod-9033-input-box): every cell of it is dim but the
 * first, which carries Claude's own inverse cursor, and the same holds for the
 * 'Try "…"' hint. So when the reader can see which cells are dim, a box whose
 * only undimmed character is the first one is empty. One typed character with
 * a dim completion after it reads as empty too; nothing longer does.
 */
const INPUT_BOX_RULE = /^─{8,}/u
const INPUT_PROMPT_ROW = /^❯(?: |$)/u
const INPUT_PLACEHOLDER_PREFIXES = ['Try "'] as const

const screenRow = (line: string): string => line.replace(/\s+/g, ' ').trim()

function inputDraftVisible(
  lines: readonly string[],
  dimless?: () => readonly string[],
): string | undefined {
  // Rows with text, each with its place on the screen: the dim-blanked screen
  // is read at the same rows, where a ghost-only row is blank.
  const rows = lines.flatMap((line, index) => {
    const text = screenRow(line)
    return text ? [{ index, text }] : []
  })
  const bottom = rows.findLastIndex((row) => INPUT_BOX_RULE.test(row.text))
  const top = rows.findLastIndex((row, i) => i < bottom && INPUT_BOX_RULE.test(row.text))
  if (top === -1 || bottom - top < 2) return undefined
  const box = rows.slice(top + 1, bottom)
  const draftOf = (texts: readonly string[]): string => {
    const [promptRow = '', ...wrapped] = texts
    return [promptRow.replace(INPUT_PROMPT_ROW, ''), ...wrapped].join('\n').trim()
  }
  if (!INPUT_PROMPT_ROW.test(box[0]?.text ?? '')) return undefined
  const draft = draftOf(box.map((row) => row.text))
  if (
    draft === 'Press up to edit queued messages' ||
    INPUT_PLACEHOLDER_PREFIXES.some((prefix) => draft.startsWith(prefix))
  )
    return ''
  if (draft === '' || !dimless) return draft
  const plain = dimless()
  const undimmed = draftOf(box.map((row) => screenRow(plain[row.index] ?? '')))
  const ghost =
    undimmed === '' || (undimmed.length === 1 && draft.length > 1 && draft.startsWith(undimmed))
  return ghost ? '' : draft
}

/**
 * Claude's question about a finished plan, measured on 2.1.358 (POD-283):
 *
 *   Would you like to proceed?
 *   ❯ 1. Yes, and use auto mode
 *     2. Yes, manually approve edits
 *     3. Tell Claude what to change
 *        shift+tab to approve with this feedback
 *   ctrl+g to edit in … · esc to cancel
 *
 * A digit takes its row; the last one takes typed words in place of its label. Which "Yes" rows
 * there are depends on the session's settings. A plan may quote all of this, so only the last
 * such question counts, and the caller looks for it only where no input box is drawn.
 */
const PLAN_QUESTION = 'Would you like to proceed?'
const PLAN_ROW = /^(❯ )?(\d)\. (.+)$/u
const PLAN_REVISE_LABELS = ['Tell Claude what to change', 'No, keep planning']
const PLAN_MODE_FOOTER = /\bplan mode on\b/

function planRowMode(label: string): PlanWorkMode | undefined {
  // A fresh conversation is no approval of this session's plan.
  if (/clear context/i.test(label)) return undefined
  if (/auto mode|bypass/i.test(label)) return 'auto'
  if (/accept edits/i.test(label)) return 'edits'
  return /manually approve/i.test(label) || label === 'Yes' ? 'ask' : undefined
}

function planDialog(visibleLines: readonly string[]): PlanScreen['dialog'] {
  const question = visibleLines.lastIndexOf(PLAN_QUESTION)
  if (question === -1) return undefined
  const below = visibleLines.slice(question + 1)
  const hint = below.findLastIndex((line) => /\besc to cancel\b/.test(line))
  if (hint === -1) return undefined
  const approve: { key: string; mode: PlanWorkMode }[] = []
  let revise: NonNullable<PlanScreen['dialog']>['revise']
  for (const [at, line] of below.slice(0, hint).entries()) {
    const row = PLAN_ROW.exec(line)
    const key = row?.[2]
    const label = row?.[3]
    if (!key || !label) continue
    if (/^Yes\b/.test(label)) {
      const mode = planRowMode(label)
      if (mode) approve.push({ key, mode })
      continue
    }
    // The first row that is no "Yes" is the last one; further numbers are typed words.
    const typed = [label, ...below.slice(at + 1, hint)]
      .filter((text) => !text.startsWith('shift+tab to approve'))
      .join('\n')
    revise = {
      key,
      takesText: true,
      selected: row[1] !== undefined,
      text: PLAN_REVISE_LABELS.includes(typed) ? '' : typed,
    }
    break
  }
  return approve.length > 0 ? { approve, ...(revise ? { revise } : {}) } : undefined
}

function planVisible(
  visibleLines: readonly string[],
  shown: { inputBox: boolean; turnRunning: boolean },
): PlanScreen | undefined {
  const dialog = shown.inputBox ? undefined : planDialog(visibleLines)
  if (dialog) return { planning: true, dialog }
  // Something else of Claude's own is drawn whole, so the question is not there.
  if (!shown.inputBox && !shown.turnRunning && !dialogVisible(visibleLines)) return undefined
  return { planning: visibleLines.some((line) => PLAN_MODE_FOOTER.test(line)) }
}

/**
 * Classify the small amount of Claude UI that has no hook or transcript
 * representation yet. This intentionally recognizes the title plus one of
 * its actions, rather than a generic "permission" word that would turn every
 * Claude dialog into a false positive.
 */
export function classifyClaudeScreen(
  lines: readonly string[],
  dimless?: () => readonly string[],
): AgentScreenObservation {
  const text = plainScreen(lines)
  const visibleLines = screenLines(lines)
  const autoMode = autoModeVisible(text, visibleLines)
  const folderTrust = !autoMode && folderTrustVisible(text, visibleLines)
  const apiKey = !autoMode && !folderTrust && apiKeyVisible(text, visibleLines)
  const resumeQuestion = !autoMode && !folderTrust && !apiKey && resumeQuestionVisible(visibleLines)
  const transcriptDisabled = visibleLines.some((line) => line.includes(CLAUDE_TRANSCRIPT_DISABLED))
  const inputDraft = inputDraftVisible(lines, dimless)
  const turnRunning = turnRunningVisible(visibleLines)
  // With an input box on screen, the resume rows are text somebody quoted.
  const resumeOpen = resumeQuestion && inputDraft === undefined
  const plan = planVisible(visibleLines, { inputBox: inputDraft !== undefined, turnRunning })
  const interactionVisible = autoMode || folderTrust || apiKey || resumeOpen
  const events: AgentStateEvent[] = autoMode
    ? [{ kind: 'needs_user', need: 'question', summary: CLAUDE_AUTO_MODE_PROMPT }]
    : folderTrust
      ? [{ kind: 'needs_user', need: 'question', summary: CLAUDE_FOLDER_TRUST_SUMMARY }]
      : apiKey
        ? [{ kind: 'needs_user', need: 'question', summary: CLAUDE_API_KEY_SUMMARY }]
        : resumeOpen
          ? [{ kind: 'needs_user', need: 'question', summary: CLAUDE_RESUME_SUMMARY }]
          : transcriptDisabled
            ? [{ kind: 'observation_gap', reason: 'transcript_disabled' }]
            : []

  return {
    events: withStateChannel(events, 'classifier'),
    interactionVisible,
    dialogOpen: interactionVisible || (inputDraft === undefined && dialogVisible(visibleLines)),
    turnRunning,
    ...(plan ? { plan } : {}),
    ...(inputDraft !== undefined ? { inputDraft } : {}),
    ...(inputDraft === undefined
      ? {
          inputCover:
            !turnRunning && limitMenuVisible(visibleLines)
              ? ('closable-menu' as const)
              : ('other' as const),
        }
      : {}),
    // Claude prints this exact standalone status line after the browser login
    // callback. It is the event that lets the daemon re-probe immediately;
    // the inventory command remains the authority for the resulting state.
    ...(CLAUDE_LOGIN_SUCCESS_SIGNALS.some((signal) => visibleLines.includes(signal))
      ? { auth: 'logged-in' as const }
      : {}),
  }
}
