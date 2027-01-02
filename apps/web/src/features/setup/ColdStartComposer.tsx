import {
  COORDINATOR_PROMPT,
  checkoutForMachine,
  countWords,
  firstTaskLaunchNote,
  firstTaskMachines,
  promptTitle,
  selectedFirstTaskMachine,
  selectedFirstTaskRepository,
} from '@podium/client-core/new-task'
import {
  appliedMentions,
  mentionApplies,
  mentionedLaunch,
  mentionLaunchPatch,
  promptWithMentions,
} from '@podium/client-core/new-task-mentions'
import { useFirstTaskRepositoryPicker } from '@podium/client-core/react'
import { CLOUD_PLACE } from '@podium/model/browser'
import { Cloud } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Shortcut } from '@/components/ui/kbd'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { CloudChoices } from '@/features/machines/CloudChoices'
import { useCloudPicker } from '@/features/machines/cloud-place'

export { COORDINATOR_PROMPT, countWords } from '@podium/client-core/new-task'
export { useFirstTaskRepositoryPicker } from '@podium/client-core/react'

import {
  AUTO,
  agentPlansAtStart,
  draftForLaunchContext,
  draftForReportedModels,
  type LaunchPickContext,
  lastLaunchPick,
  readLastLaunchPicks,
  rememberLaunchPick,
} from '@podium/client-core/agent-models'
import { randomUUID } from '@podium/client-core/id'
import { dropSentTask, giveBackSentTask, keepSentTask } from '@podium/client-core/sent-task'
import {
  bareSecretCommand,
  dropHeldSecrets,
  holdSecret,
  insertSecretText,
  placeHeldSecrets,
  secretMarker,
  secretsIn,
  takeSecretCommand,
} from '@podium/client-core/session-secret'
import {
  FIRST_TASK_ACTIVATION_DRAFT_KEY,
  FLIGHT_DECK_COLUMN_MODE_KEY,
  LAST_LAUNCH_PICK_KEY,
  NEW_TASK_MORE_KEY,
} from '@podium/client-core/ui-state'
import {
  activationAgentReadiness,
  agentCanLaunch,
  agentControlHelp,
  launchAgentKind,
  machineViewsFromWire,
} from '@podium/client-core/values'
import { RULES_SKIPPED_TEXT, rulePreviewText } from '@podium/client-graph/agent-rule-preview'
import { issueWrites } from '@podium/commands/issues-synced'
import { asIssueId, asMutationId, asSessionId } from '@podium/model'
import {
  agentLoginCondition,
  asMachineId,
  DEFAULT_HARNESS_AGENT,
  ISSUE_STATUS_LABELS,
  type IssueStage,
  machinePathBasename,
  machinePresence,
  withoutMentionLinks,
} from '@podium/model/browser'
import { ChevronDown, Folder, Monitor, Paperclip, SlidersHorizontal } from 'lucide-react'
import type { JSX } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { AttachmentStrip } from '@/features/chat/AttachmentStrip'
import { SecretForm } from '@/features/chat/SecretForm'
import { useAttachments } from '@/features/chat/use-attachments'
import { useComposerChord } from '@/features/chat/use-composer-chord'
import {
  type CredentialPick,
  CredentialPicker,
  shownCredential,
} from '@/features/credentials/session/CredentialPicker'
import {
  useHarnessAccepts,
  useSessionCredentials,
} from '@/features/credentials/session/use-session-credentials'
import { PriorityGlyph, StageGlyph } from '@/features/issues/issue-glyphs'
import { usePromptRulePreview } from '@/features/issues/use-agent-rule-preview'
import {
  useSettingsPersistedUiState as usePersistedUiState,
  useSettingsCatalog,
  useSettingsDraftSeed,
  useSettingsSetupSummary,
} from '@/features/settings/readers'
import { useSettingsClient } from '@/features/settings/stable-access'
import { CapabilityAgentMenu } from '@/features/setup-agents/CapabilityAgentMenu'
import { useTipMoment } from '@/features/tips'
import { useGitHubStarOnNewPrompt } from '@/features/tips/github-star-tip'
import { noteFirstSend } from '@/features/worklist/first-send-tip'
import {
  type AgentRowStatus,
  agentFleetStatus,
  candidateFromAvailability,
} from '@/lib/agent-capability'
import { HelpButton } from '@/lib/ControlHelp'
import {
  ISSUE_AGENT_KINDS,
  issueAgentIcon,
  issueAgentKind,
  issueAgentLabel,
} from '@/lib/issue-agents'
import { EffortPicker, ModelPicker } from '@/lib/ModelEffortPicker'
import { type ChipTarget, MentionField, type MentionFieldHandle } from '@/lib/mentions/MentionField'
import { type MentionOption, modelEffortOptions } from '@/lib/mentions/mention-options'
import { ariaShortcut, modChord } from '@/lib/mod-chord'
import { useMyCodingHarness } from '@/lib/my-preferences'
import { PlanModeMenu } from '@/lib/PlanModeMenu'
import { PropertyMenu } from '@/lib/PropertyMenu'
import { registerQuoteSink } from '@/lib/quote/quote-sinks'
import { headlessRuntimeDrivers, terminalRuntimeDriver } from '@/lib/runtime-driver-options'
import { useFeature } from '@/lib/use-feature'
import { useModelCatalog } from '@/lib/use-model-catalog'
import { cn } from '@/lib/utils'
import { FIRST_PROMPT_ANCHOR, FirstPromptGhost, firstPromptCards } from './FirstPromptTip'
import {
  clearFirstTaskDraft,
  type FirstTaskDraft,
  readFirstTaskDraft,
  serializeFirstTaskDraft,
  withoutCreateReservation,
} from './first-task-draft'
import { RunModeMenu } from './RunModeMenu'
import { type RunMode, runModeChoice } from './run-mode'
import { SetupError } from './SetupFeedback'
import { useTaskMentions } from './use-task-mentions'

const readMoreOpen = (raw: string | null): boolean => raw === 'open'
const writeMoreOpen = (open: boolean): string | null => (open ? 'open' : null)

/** What a task gets when nobody picks a priority. */
const DEFAULT_PRIORITY = 2
const PRIORITY_OPTIONS = [0, 1, 2, 3, 4].map((priority) => ({
  value: String(priority),
  label: `P${priority}`,
  icon: <PriorityGlyph priority={priority} />,
}))
/** Where a task with no agent may wait. Done is a close, and Proposed is for suggestions. */
const SAVE_STAGE_OPTIONS = (['backlog', 'planning', 'in_progress', 'review'] as const).map(
  (stage) => ({
    value: stage,
    label: ISSUE_STATUS_LABELS[stage],
    icon: <StageGlyph stage={stage} />,
  }),
)

function repoLabel(repo: { path: string; name?: string }): string {
  return repo.name ?? (machinePathBasename(repo.path) || repo.path)
}

/**
 * THE BRIEF IS WHERE THE ATTACHED PATHS GO (POD-1203).
 *
 * Persisted launches from before direct issue attachments still carry daemon
 * paths. Keep those retries readable without putting paths into human-facing
 * issue metadata. New launches send browser bytes to the draft issue instead.
 *
 * The chat composer's own convention is paths first, then prose; the ordering
 * differs here for the same reason the fields do — an issue leads with its
 * summary, and the spec says so.
 */
function attachmentBrief(paths: readonly string[]): string {
  if (paths.length === 0) return ''
  return [
    paths.length === 1
      ? 'The operator attached this file to the mission:'
      : 'The operator attached these files to the mission:',
    ...paths,
  ].join('\n')
}

export function ColdStartComposer({
  first,
  autoFocus = false,
  onLaunched,
  saveStage: openedStage,
  onSaved,
}: {
  first: boolean
  /** Take focus on mount — the New task overlay opens ready to type. */
  autoFocus?: boolean
  /** A launch went out; the overlay that hosts this box gets out of the way. */
  onLaunched?: () => void
  /** Where Save for later files the task: the board column this was opened from. */
  saveStage?: IssueStage
  onSaved?: () => void
}): JSX.Element {
  const {
    trpc,
    uiState,
    focusIssueSession,
    spawnDraftAgent,
    spawnIssueAgent,
    startIssueSession,
    setSelectedIssueId,
    setSelectedWorktree,
    setPane,
    setPanelMode,
    setView,
    setOpenIssueId,
  } = useSettingsClient()
  const { repos, machines } = useSettingsCatalog()
  const { usage: repositoryUsage, defaultAgent: recentAgent } = useSettingsSetupSummary(repos)
  /**
   * THE PICKER OFFERS EXACTLY WHAT LAUNCH CAN RESOLVE (POD-1582).
   *
   * Two rules that used to disagree. The list came from `sidebarSections`,
   * which drops nothing by `kind`, while `checkoutForMachine` rejects a
   * `worktree` — so a linked worktree registered as its own root, with no
   * registered parent to nest it under, rendered as a project whose Launch
   * button could never enable and whose only explanation was an agent-setup
   * message about an agent that was fine. One predicate now answers both: an
   * entry is listed only if it resolves to a real checkout somewhere.
   *
   * The pool maintains agent usage maxima by path as session keys change.
   * This picker asks only for its displayed repository/worktree roots.
   */
  const { repoChoices, onOpenChange: onRepositoryPickerOpen } = useFirstTaskRepositoryPicker(
    repos,
    repositoryUsage,
  )
  /**
   * THE DRAFT IS SUBSCRIBED, NOT SEEDED (POD-1469).
   *
   * A `useState(() => uiState.get(...))` initializer runs once, and this box is
   * mounted for the whole time the shell has nothing selected — which is exactly
   * the state `New task` and `Start first task` are pressed from. Those write the
   * seed into this key and clear the selection; with a seeded copy the composer
   * never re-read it, so the sidebar's buttons appeared to do nothing: the old
   * half-typed prompt stayed on screen, the named project was discarded, and the
   * next keystroke wrote the stale draft back over the seed.
   *
   * `usePersistedUiState` removes that second source of truth by construction —
   * the stored row IS the state. This key is device-local, so the write and the
   * read back are synchronous and typing costs the same render it always did.
   */
  const [draft, setDraft] = usePersistedUiState(
    FIRST_TASK_ACTIVATION_DRAFT_KEY,
    readFirstTaskDraft,
    serializeFirstTaskDraft,
  )
  const [lastLaunchPicks] = usePersistedUiState(
    LAST_LAUNCH_PICK_KEY,
    readLastLaunchPicks,
    JSON.stringify,
  )
  const { loading: draftLoading } = useSettingsDraftSeed(
    FIRST_TASK_ACTIVATION_DRAFT_KEY,
    readFirstTaskDraft,
  )
  const previousLaunchContext = useRef<LaunchPickContext | undefined>(undefined)
  // Launch choices stay in this composer's draft. Only Settings › Agents
  // changes the synced default used by other launches.
  const agentSetting = useMyCodingHarness()
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  // MORE: priority, stage and Create more, closed until used. It opens the way it was left on this
  // device, and from a board column, whose stage it then shows.
  const [moreKept, setMoreKept] = usePersistedUiState(
    NEW_TASK_MORE_KEY,
    readMoreOpen,
    writeMoreOpen,
  )
  const [moreHere, setMoreHere] = useState(openedStage !== undefined)
  const moreOpen = !first && (moreKept || moreHere)
  const [saveStage, setSaveStage] = useState<IssueStage>(openedStage ?? 'backlog')
  const [createMore, setCreateMore] = useState(false)
  const priority = draft.priority ?? DEFAULT_PRIORITY
  const pickedPriority = priority !== DEFAULT_PRIORITY ? { priority } : {}
  const runtimeDriversEnabled = useFeature('runtime-drivers')
  const [pickedRunMode, setPickedRunMode] = useState<RunMode>()
  // Durable launch failures belong to the draft, not component lifetime. The
  // recovery composer can mount one microtask before the outcome writes its
  // error; reading the subscribed draft lets that late value appear. Local
  // state is reserved for synchronous faults that never reached persistence.
  const [transientError, setError] = useState<string | null>(null)
  const error = draft.launchError || transientError

  /**
   * `use` IS A CODE-EXECUTION BOUNDARY, AND THIS IS NOW WHERE IT IS DRAWN
   * (§3.1.4 M5, moved here by POD-1469).
   *
   * The sidebar's agent → repo → machine menu used to be the surface that read
   * `use` before offering a host — it is gone, and this picker inherited its
   * job. Machines the principal cannot even SEE are already absent (the server's
   * per-principal projection); what is left to read is `use`, per LIST rather
   * than per machine, so a single-machine deployment that evaluates nothing is
   * not left with an empty picker. `unauthorized` is not the same answer as
   * `unreachable` and must not be collapsed into one: waiting fixes the second
   * and never the first, so the row says which it is and the launch is refused
   * only for the first.
   */
  // Memoized on `machines` alone: this box re-renders on every keystroke in the
  // prompt, and neither set has anything to do with what was typed.
  const { authorized } = useMemo(() => {
    const views = machineViewsFromWire(machines)
    return {
      authorized: new Set(
        views.filter((view) => view.availability !== 'unauthorized').map((view) => view.machine.id),
      ),
    }
  }, [machines])
  const selectedRepo = selectedFirstTaskRepository(repoChoices, draft.repoPath)
  const targetMachines = firstTaskMachines(selectedRepo, machines)
  // AN UNAUTHORIZED HOST IS LISTED, NEVER DEFAULTED. Removing it would collapse
  // "ask its owner" into "that machine does not exist", which is the reading M5
  // spends its whole argument keeping apart — and the operator would have no way
  // to find out why the host they can see is not on offer. So the row stays,
  // says `no access`, and only the DEFAULT skips over it.
  //
  // A REMEMBERED HOST IS NOT A PICK (POD-4630). The effect below writes every
  // resolution back into the draft, so `draft.machineId` is usually yesterday's
  // default, and it outlives that machine going offline. It wins only while it
  // is usable, or when nothing on the list is; a pick made in THIS box wins
  // outright, offline or not, so the picker never undoes the operator's click.
  const [pickedMachineId, setPickedMachineId] = useState<string>()
  const picker = useCloudPicker()
  const preference = pickedMachineId ?? picker.preferred ?? draft.machineId
  const cloud = picker.enabled && preference === CLOUD_PLACE
  const selectedMachine = cloud
    ? undefined
    : selectedFirstTaskMachine(targetMachines, preference, pickedMachineId, machines)
  const placeId = cloud ? CLOUD_PLACE : selectedMachine?.id
  const selectedCheckout = selectedRepo
    ? checkoutForMachine(repos, selectedRepo, selectedMachine?.id, draft.repoPath)
    : undefined
  /** A host the operator may see but not run on. Everything that starts work
   *  refuses on it; the picker still shows it, saying why. */
  const machineDenied = selectedMachine !== undefined && !authorized.has(selectedMachine.id)
  // A choice in this draft wins, then the saved Agents default. Availability
  // may choose another runnable harness for this launch without changing it.
  const defaultAgent =
    issueAgentKind(agentSetting && agentSetting !== 'auto' ? agentSetting : recentAgent) ??
    DEFAULT_HARNESS_AGENT

  const agent = launchAgentKind({
    picked: issueAgentKind(draft.agent),
    preferred: defaultAgent,
    candidates: ISSUE_AGENT_KINDS,
    readiness: (candidate) =>
      cloud
        ? { state: picker.supports(candidate) ? 'ready' : 'missing' }
        : activationAgentReadiness(
            selectedCheckout,
            selectedMachine ? [selectedMachine] : machines,
            candidate,
          ),
  })
  const readiness = cloud
    ? { state: picker.supports(agent) ? ('ready' as const) : ('missing' as const) }
    : activationAgentReadiness(
        selectedCheckout,
        selectedMachine ? [selectedMachine] : machines,
        agent,
      )
  // What the selected machine reported for this harness; `undefined` until the
  // list arrives, or if it never does. See `draftForReportedModels`.
  const modelCatalog = useModelCatalog(selectedMachine?.id, cloud ? agent : undefined)
  const reportedModels = modelCatalog[agent]
  const availableHeadedDriver = runtimeDriversEnabled
    ? terminalRuntimeDriver(selectedMachine, agent)
    : undefined
  // CHAT OR CLI (POD-7516). One Chat driver per harness: the first headless
  // driver the machine reports. The default follows inventory updates until the
  // person picks a way to run.
  const chatDriver =
    runtimeDriversEnabled && selectedMachine
      ? headlessRuntimeDrivers(selectedMachine, agent)[0]
      : undefined
  const runMode = runModeChoice({
    chatDriverId: chatDriver?.id,
    chatSignedOut:
      selectedMachine !== undefined &&
      chatDriver !== undefined &&
      agentLoginCondition(selectedMachine, chatDriver.harness) === 'logged-out',
    cliAvailable: availableHeadedDriver !== undefined,
    picked: cloud ? undefined : pickedRunMode,
  })
  const headedLaunch = !cloud && runMode.mode === 'cli'
  /**
   * SIGNED OUT IS NOT A DEAD END FOR A HEADED LAUNCH (POD-3911).
   *
   * A headed session runs the harness in its own terminal, and that terminal is
   * where the operator signs in — until Podium manages logins, the only place
   * they can. Refusing the launch left them with no way forward from here. A
   * headless driver has no screen to sign in on, so it stays refused; the
   * headless driver list already drops signed-out drivers.
   */
  const ready = agentCanLaunch(readiness, { headed: headedLaunch })
  const signInFirst = ready && readiness.state === 'logged-out'
  // Omitting the override lets the daemon bind the harness's terminal driver.
  const requestedDriverId = runMode.driverId
  // PLAN MODE (POD-120): Codex takes it from its chat only, so its CLI start does not offer it.
  const planOffered = agentPlansAtStart(agent, headedLaunch)
  const planMode = planOffered && draft.planMode !== 'off' ? draft.planMode : undefined
  // THE CREDENTIAL (credential management §9): the default for this harness,
  // or what the person picked for this harness on this machine. Sent as shown;
  // nothing is sent until the list has loaded, and the server applies the default.
  const credentials = useSessionCredentials()
  const acceptsOf = useHarnessAccepts(selectedMachine?.id)
  const [credentialPick, setCredentialPick] = useState<CredentialPick | undefined>(undefined)
  const credentialInput = {
    harness: agent,
    machineId: selectedMachine?.id,
    ...(requestedDriverId !== undefined ? { driverId: requestedDriverId } : {}),
    views: credentials.views,
    accepts: acceptsOf(agent),
    defaultId: credentials.defaults[agent],
    custodianOf: credentials.custodianOf,
    pick: credentialPick,
  }
  const credentialId = shownCredential(credentialInput)
  // MY AGENT RULES (POD-59) choose only while nothing in this box was picked: a way to run and a
  // credential belong to the agent shown, so picking one of those keeps that agent too.
  const picked =
    draft.launchPicked === true || pickedRunMode !== undefined || credentialPick !== undefined
  const promptPreview = usePromptRulePreview(withoutMentionLinks(draft.title), selectedRepo?.repoId)
  const rulePreview = picked || draft.pendingIssueId ? undefined : promptPreview
  const followRules = (): void => {
    setPickedRunMode(undefined)
    setCredentialPick(undefined)
    setDraft(withoutCreateReservation({ ...draft, launchPicked: false }))
  }
  /**
   * THE SAME REFUSAL VOCABULARY AS EVERY OTHER SPAWN MENU (POD-1201).
   *
   * This chip used PropertyMenu, which has no idea a harness can be missing,
   * signed out, or unauthorized — so Cursor on a machine without Cursor looked
   * exactly as startable as Grok. CapabilityAgentMenu is the shared picker the
   * issue page, the new-issue dialog and the tab strip already wear; the
   * reading is the selected host, because that is the host Launch will spend.
   */
  const agentOptions = useMemo(() => {
    const hosts = selectedMachine ? [selectedMachine] : []
    return ISSUE_AGENT_KINDS.map((kind) => {
      const label = issueAgentLabel(kind)
      const candidates = hosts.map((machine) =>
        candidateFromAvailability(
          machine,
          !authorized.has(machine.id)
            ? 'unauthorized'
            : machine.online
              ? 'available'
              : 'unreachable',
          kind,
        ),
      )
      return {
        value: kind,
        label,
        icon: issueAgentIcon(kind, 13),
        status: cloud
          ? picker.status(kind)
          : hosts.length > 0
            ? agentFleetStatus(candidates, label)
            : {},
      }
    })
  }, [authorized, selectedMachine, cloud, picker])

  /** The home composer has no issue yet. Picked files are held on the server
   *  (POD-2148); `sessions.create` claims them into the new draft, and its
   *  first prompt hands them to the agent like any chat message. */
  const [uploadScope] = useState(() => asSessionId(`coldstart-${randomUUID()}`))
  const attachments = useAttachments({
    sessionId: uploadScope,
    trpc,
    destination: 'issue',
    draft: { attachments: draft.attachments, uiState },
  })

  const inputRef = useRef<MentionFieldHandle>(null)
  const [rootEl, setRootEl] = useState<HTMLFieldSetElement | null>(null)

  // ---- mentions (POD-280): what `@` names, and what naming it sets ----
  const [mentionQuery, setMentionQuery] = useState<string | null>(null)
  // As in the agent menu: one that is not installed here is not offered, any other says why.
  const mentionHarnesses = useMemo(
    () =>
      agentOptions.flatMap(({ value, status }) => {
        const { hidden, hint }: AgentRowStatus = status
        return hidden ? [] : [{ kind: value, ...(hint ? { hint } : {}) }]
      }),
    [agentOptions],
  )
  const mentions = useTaskMentions({
    text: draft.title,
    query: mentionQuery,
    agent,
    model: draft.model,
    models: modelCatalog,
    harnesses: mentionHarnesses,
    checkout: selectedCheckout,
    machineId: selectedMachine?.id,
  })
  /** The controls as a launch would send them; while a rule still chooses, no agent is set. */
  const launchControls = { ...draft, agent: rulePreview ? ('' as const) : agent, priority }
  const applied = appliedMentions(draft.title, launchControls)
  /** Controls a mention set, in the draft. The harness is marked as the one these belong to, or
   *  the restore below would put its last model over them. */
  const withPicks = (next: FirstTaskDraft): FirstTaskDraft => {
    if (next.agent && next.agent !== agent) {
      setPickedRunMode(undefined)
      if (placeId) previousLaunchContext.current = { machineId: placeId, harness: next.agent }
    }
    return withoutCreateReservation(next)
  }
  const writePrompt = (title: string): void => {
    const patch = mentionLaunchPatch(draft.title, title, draft, (kind) =>
      lastLaunchPick(lastLaunchPicks, { machineId: placeId ?? '', harness: kind }),
    )
    setDraft(withPicks({ ...draft, ...patch, title }))
  }
  /** What a chip offers when it is clicked: to run this task with it, its levels, to take it out. */
  const chipOptions = (chip: ChipTarget): MentionOption[] => {
    const { mention } = chip
    const group = 'This mention'
    const use = (label: string, patch: Partial<FirstTaskDraft>): MentionOption[] =>
      mentionApplies(mention, launchControls)
        ? []
        : [
            {
              id: 'use',
              group,
              label,
              mark: mention,
              run: () => setDraft(withPicks({ ...draft, ...patch })),
            },
          ]
    const picked = { launchPicked: true, launchPickTouched: true }
    const remove: MentionOption = {
      id: 'remove',
      group,
      label: 'Remove',
      run: () => chip.replace(''),
    }
    if (mention.kind === 'model') {
      const kind = issueAgentKind(mention.agent)
      return [
        ...modelEffortOptions(
          mention,
          chip.label,
          modelCatalog[mention.agent]?.find(({ value }) => value === mention.model),
        ),
        ...(kind
          ? use('Run this task with it', {
              agent: kind,
              model: mention.model,
              effort: mention.effort ?? AUTO,
              ...picked,
            })
          : []),
        remove,
      ]
    }
    if (mention.kind === 'agent') {
      const kind = issueAgentKind(mention.agent)
      return [
        ...(kind
          ? use('Run this task with it', {
              agent: kind,
              ...lastLaunchPick(lastLaunchPicks, { machineId: placeId ?? '', harness: kind }),
              ...picked,
            })
          : []),
        remove,
      ]
    }
    if (mention.kind === 'effort')
      return [
        // A level is a model's own: on Auto there is none to set it on.
        ...(draft.model === AUTO
          ? []
          : use('Use for this task', { effort: mention.effort, ...picked })),
        remove,
      ]
    if (mention.kind === 'priority')
      return [...use('Set as the priority', { priority: mention.priority }), remove]
    return [remove]
  }
  // Mount-only: the overlay opens ready to type, and the caret lands after any
  // prompt the draft brought back.
  useEffect(() => {
    if (!autoFocus) return
    inputRef.current?.focusEnd()
  }, [autoFocus])
  /**
   * THE FOCUS CHORD (POD-993). The session prompt already answers ⌘/ (and ⌘L
   * from the macOS View menu). This box is the prompt when nothing is open, so
   * it registers as the same target: the slash chord via the shared listener,
   * and `__PODIUM_FOCUS_SESSION_PROMPT__` so the native menu has somewhere to
   * land when there is no session panel.
   */
  const focusField = useCallback(() => {
    inputRef.current?.focus()
  }, [])
  useComposerChord(rootEl, focusField)
  // A drawn-on image goes back to this box (POD-10).
  const attachDisabled = busy || Boolean(draft.pendingIssueId || draft.createIssueId)
  const { processFiles } = attachments
  useEffect(() => {
    const composer = inputRef.current?.dom
    if (!rootEl || !composer || attachDisabled) return
    return registerQuoteSink({
      scope: rootEl,
      composer,
      attach: (files) => void processFiles(files),
      name: () => 'New task',
    })
  }, [rootEl, attachDisabled, processFiles])
  /** First Flights moment 1 (POD-2196). The ghost demo never touches the draft. */
  const [ghost, setGhost] = useState(false)
  const [tipShowing, setTipShowing] = useState(false)
  useGitHubStarOnNewPrompt({ first, setShowing: setTipShowing })
  useTipMoment('first-prompt', {
    active: first,
    cards: firstPromptCards({ setGhost, setShowing: setTipShowing, focusComposer: focusField }),
  })
  useEffect(() => {
    const globals = globalThis as { __PODIUM_FOCUS_SESSION_PROMPT__?: () => void }
    globals.__PODIUM_FOCUS_SESSION_PROMPT__ = focusField
    return () => {
      if (globals.__PODIUM_FOCUS_SESSION_PROMPT__ === focusField) {
        delete globals.__PODIUM_FOCUS_SESSION_PROMPT__
      }
    }
  }, [focusField])
  /**
   * A DIFFERENT PATH FOR THE SAME PROJECT IS NOT A DIFFERENT PROJECT (POD-1582).
   *
   * `selectedRepo` deliberately matches a draft whose `repoPath` is one of the
   * entry's machine-specific paths rather than the group's canonical one — that
   * is how a draft written on one machine still finds its project. Comparing
   * against `selectedRepo.path` alone then read that alias as a repo SWITCH, so
   * the first render after such a draft loaded rewrote it with `model: AUTO,
   * effort: AUTO` and the operator's choices were gone before they touched
   * anything.
   *
   * A repo switch on the same machine keeps the pills. A different machine or
   * harness restores its last launched pair, then validates its reported list.
   * On open, a saved draft's own pick wins (including explicitly picked Auto).
   *
   * The alias is also kept rather than canonicalised, because it is the only
   * record of WHICH checkout the operator meant when one origin has two on a
   * machine — `checkoutForMachine` reads it back as `prefer`.
   */
  useEffect(() => {
    if (!selectedRepo || draftLoading) return
    const aliases = [selectedRepo.path, ...(selectedRepo.machines ?? []).map(({ path }) => path)]
    const repoChanged = !aliases.includes(draft.repoPath)
    const machineChanged = placeId && draft.machineId !== placeId
    /**
     * NOT BEFORE THE SETTINGS LAND (POD-1469).
     *
     * This clause is what writes the resolved harness into the draft, and the
     * draft then OUTRANKS everything — it is the operator's own pick. So filling
     * it one render too early is not a cosmetic race: on the first paint
     * `agentSetting` is still undefined, `defaultAgent` is therefore the bare
     * `claude-code` fallback, and this effect pinned that into the draft before
     * the settings query had answered. Every later render read the draft and
     * found `claude-code` sitting there, so an operator whose harness is Codex
     * got Claude Code on every new task — and the `roles.coding` read this whole
     * resolution rests on could never be seen to matter.
     *
     * The repo and machine clauses have no such problem: both come from the
     * replica, which is already there on the first paint.
     */
    const agentChanged = !draft.agent && agentSetting !== undefined
    let next = {
      ...draft,
      repoPath: repoChanged ? selectedRepo.path : draft.repoPath,
      machineId: placeId ?? '',
      ...(agentChanged ? { agent } : {}),
    }
    // Wait for the default harness before restoring a pair. A launch that owns
    // the draft keeps its reserved request unchanged for retries.
    if (
      !busy &&
      !draft.pendingIssueId &&
      !draft.createIssueId &&
      placeId &&
      (draft.agent || agentSetting !== undefined)
    ) {
      const context = { machineId: placeId, harness: agent }
      next = draftForLaunchContext(next, previousLaunchContext.current, context, lastLaunchPicks)
      previousLaunchContext.current = context
      next = draftForReportedModels(next, reportedModels) ?? next
    }
    if (
      repoChanged ||
      machineChanged ||
      agentChanged ||
      next.model !== draft.model ||
      next.effort !== draft.effort ||
      next.launchPickTouched !== draft.launchPickTouched
    )
      setDraft(next)
  }, [
    agent,
    agentSetting,
    busy,
    draft,
    draftLoading,
    lastLaunchPicks,
    reportedModels,
    placeId,
    selectedRepo,
    setDraft,
  ])

  // ---- /secret (POD-132): held in memory until Start, never in the draft, which is stored ----
  // Set while the form is open; the value is what was typed or pasted after the command.
  const [secret, setSecret] = useState<string>()
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const closeSecret = (): void => {
    setSecret(undefined)
    focusField()
  }
  const insertSecret = (marker: string): void => {
    const field = inputRef.current
    const now = field?.text() ?? draft.title
    // Given again under its name: the text already says where it belongs.
    if (!now.includes(marker))
      setDraft(
        withoutCreateReservation({
          ...draft,
          title: insertSecretText(now, field?.caret() ?? now.length, marker),
        }),
      )
    setError(null)
    closeSecret()
  }

  const selectRepo = (repoPath: string): void => {
    const repo = repoChoices.find((candidate) => candidate.path === repoPath)
    const candidates = firstTaskMachines(repo, machines)
    const machine = selectedFirstTaskMachine(candidates, '', undefined, machines)
    setError(null)
    setPickedMachineId(undefined)
    setDraft({
      ...draft,
      repoPath,
      machineId: machine?.id ?? '',
      pendingIssueId: '',
      createIssueId: '',
      createSessionId: '',
      createMutationId: '',
      launchKind: '',
      startMutationId: '',
      attachmentPaths: [],
      launchError: '',
    })
  }

  const selectMachine = (machineId: string): void => {
    setError(null)
    if (machineId !== CLOUD_PLACE) picker.machine(machineId)
    setPickedRunMode(undefined)
    setPickedMachineId(machineId)
    setDraft(withoutCreateReservation({ ...draft, machineId }))
  }

  /**
   * LAUNCH WITH NOTHING WRITTEN: the agent, on this machine, in a new tab
   * (POD-1469).
   *
   * This is the action the sidebar's `New <Agent> in <Repo>` chip used to be,
   * and it is the same call it made — an optimistic `spawnDraftAgent` into a
   * fresh draft vessel, navigated with the client-minted ids so the tab is there
   * on the click rather than on the broadcast. What moved is WHERE the choices
   * are made: the harness, its model and effort, and the host are the four
   * pickers directly under this button instead of a chevron menu hidden inside
   * the chip.
   *
   * NO ISSUE IS WRITTEN FROM HERE. The draft vessel is what `spawnDraftAgent`
   * makes, and it stays a vessel — a CLI session the operator opened is not a
   * mission with a brief, and inventing a title for it out of nothing is how the
   * column fills with `Untitled task`.
   */
  const startWithoutPrompt = (): void => {
    if (busy || !selectedRepo || !selectedCheckout || !placeId || machineDenied || !ready) return
    const placement = cloud ? { cloud: picker.place } : { machineId: asMachineId(placeId) }
    // The CHECKOUT's path, not the project's: a repo present on more than one
    // host has a different path on each, and the vessel has to land in the one
    // that exists on the machine the operator picked.
    const { sessionId, issueId } = spawnDraftAgent({
      target: {
        path: selectedCheckout.path,
        repoPath: selectedCheckout.path,
        ...placement,
        ...(selectedRepo.repoId !== undefined ? { repoId: selectedRepo.repoId } : {}),
      },
      agentKind: agent,
      ...pickedPriority,
      ...(draft.model !== AUTO ? { model: draft.model } : {}),
      ...(draft.effort !== AUTO ? { effort: draft.effort } : {}),
      ...(planMode ? { planMode } : {}),
      ...(requestedDriverId !== undefined ? { requestedDriverId } : {}),
      ...(credentialId !== undefined ? { credentialId } : {}),
    })
    // The prompt was never written, so nothing is left to restore — but the
    // instruments were chosen and stay chosen for the next one.
    setDraft({ ...draft, title: '', priority: undefined })
    setSelectedIssueId(issueId)
    setSelectedWorktree(selectedCheckout.path)
    // A promptless headed launch opens its terminal (POD-1669). Set the new
    // session's surface before opening its pane so it wins over startScreen.
    setPanelMode(sessionId, headedLaunch ? 'native' : 'chat')
    setPane('A', sessionId)
    setView('workspace')
  }

  /** The ids this start uses: a retry's own, else new ones. */
  const createIds = () =>
    draft.launchKind === 'draft' &&
    draft.createIssueId &&
    draft.createSessionId &&
    draft.createMutationId
      ? {
          issueId: draft.createIssueId,
          sessionId: draft.createSessionId,
          mutationId: draft.createMutationId,
        }
      : {
          issueId: asIssueId(`iss_${randomUUID()}`),
          sessionId: asSessionId(randomUUID()),
          mutationId: asMutationId(randomUUID()),
        }

  /** What the agent is told about the mentions in its prompt. */
  const mentionFacts = {
    ...(rulePreview ? {} : { runs: { agent, model: draft.model, effort: draft.effort } }),
    priority,
    tasks: mentions.tasks,
    sessions: mentions.sessions,
    branches: mentions.branches,
  }

  /** `placed`: its secrets are on the machine, for these ids, and this prompt names them. */
  const start = (placed?: { ids: ReturnType<typeof createIds>; prompt: string }): void => {
    const prompt = draft.title.trim()
    if (
      busy ||
      attachments.uploading ||
      !selectedRepo ||
      !selectedCheckout ||
      !placeId ||
      machineDenied ||
      !ready ||
      (!draft.pendingIssueId && !prompt)
    )
      return
    setBusy(true)
    setError(null)
    try {
      const readyAttachments = attachments.ready()
      const attachmentPaths =
        draft.attachmentPaths.length > 0 ? draft.attachmentPaths : readyAttachments.paths
      const uploaded = readyAttachments.refs
      const brief = attachmentBrief(attachmentPaths)
      // Drafts left by the old two-mutation path may already have a durable issue.
      // Finish those in place; every new launch uses the single optimistic path.
      if (draft.pendingIssueId) {
        const pendingIssueId = draft.pendingIssueId
        const startMutationId = draft.startMutationId || asMutationId(randomUUID())
        setDraft({ ...draft, startMutationId, launchError: '' })
        // An `issue.begin` record under the draft's mutation id (POD-6526): a
        // retry writes the same record. Queued is launched; a later failure is
        // told once, from the record.
        void startIssueSession({
          issueId: asIssueId(pendingIssueId),
          mode: 'begin',
          mutationId: startMutationId,
        })
          .settled.then(async (queued) => {
            if (!queued) throw new Error("Couldn't start the task")
            clearFirstTaskDraft(uiState)
            attachments.clear()
            const opened = await focusIssueSession(pendingIssueId)
            if (opened) setPanelMode(opened, 'chat')
          })
          .catch((cause) => {
            const launchError = cause instanceof Error ? cause.message : String(cause)
            setDraft({ ...draft, startMutationId, launchError })
            setBusy(false)
          })
        return
      }

      // A pre-POD-1838 checkpoint may already name a real issue mutation. Finish
      // that exact launch instead of changing its meaning during a retry.
      const legacyIssueId = draft.createIssueId || undefined
      const legacySessionId = draft.createSessionId || undefined
      const legacyMutationId = draft.createMutationId || undefined
      if (
        draft.launchKind !== 'draft' &&
        legacyIssueId !== undefined &&
        legacySessionId !== undefined &&
        legacyMutationId !== undefined
      ) {
        const launchDraft: FirstTaskDraft = {
          ...draft,
          launchKind: 'issue',
          title: prompt,
          attachmentPaths: [...attachmentPaths],
          launchError: '',
        }
        setDraft(launchDraft)
        const started = spawnIssueAgent({
          issueId: legacyIssueId,
          sessionId: legacySessionId,
          mutationId: legacyMutationId,
          target: {
            path: selectedCheckout.path,
            repoPath: selectedCheckout.path,
            ...(cloud ? { cloud: picker.place } : { machineId: asMachineId(placeId) }),
            ...(selectedRepo.repoId !== undefined ? { repoId: selectedRepo.repoId } : {}),
          },
          title: promptTitle(prompt),
          description: prompt,
          ...(brief ? { brief } : {}),
          ...(selectedCheckout.branch?.trim()
            ? { parentBranch: selectedCheckout.branch.trim() }
            : {}),
          agentKind: agent,
          ...(draft.model !== AUTO ? { model: draft.model } : {}),
          ...(draft.effort !== AUTO ? { effort: draft.effort } : {}),
        })
        attachments.clear()
        void started.outcome.then((outcome) => {
          if (outcome === 'started') {
            clearFirstTaskDraft(uiState)
            return
          }
          // Not queued at all (a start that fails later shows on its task).
          setDraft({ ...launchDraft, launchError: "Couldn't start the task." })
          setBusy(false)
        })
        if (first) noteFirstSend(uiState, started.issueId)
        setSelectedIssueId(started.issueId)
        setSelectedWorktree(selectedCheckout.path)
        setPanelMode(started.sessionId, 'chat')
        setPane('A', started.sessionId)
        setView('workspace')
        // Filed as a proposal: no agent comes, so show the task rather than
        // the pane of a session that will never exist.
        void started.proposed.then((proposed) => {
          if (!proposed) return
          setPane('A', null)
          setOpenIssueId(started.issueId)
          setView('issues')
        })
        return
      }

      const retryCreate = placed?.ids ?? createIds()
      const launchDraft: FirstTaskDraft = {
        ...draft,
        launchKind: 'draft',
        title: prompt,
        pendingIssueId: '',
        createIssueId: retryCreate.issueId,
        createSessionId: retryCreate.sessionId,
        createMutationId: retryCreate.mutationId,
        startMutationId: '',
        attachmentPaths: [...attachmentPaths],
        launchError: '',
      }
      // Persist BEFORE dispatch. If this tab dies after the authority accepts
      // the mutation, the next Launch reuses these exact identities instead of
      // minting a second draft session around a response it never saw.
      setDraft(launchDraft)
      // The start can still be cancelled or fail: its text comes back then.
      keepSentTask(uiState, launchDraft)
      const started = spawnDraftAgent({
        ...retryCreate,
        ...(uploaded.length ? { attachments: uploaded } : {}),
        target: {
          path: selectedCheckout.path,
          repoPath: selectedCheckout.path,
          ...(cloud ? { cloud: picker.place } : { machineId: asMachineId(placeId) }),
          ...(selectedRepo.repoId !== undefined ? { repoId: selectedRepo.repoId } : {}),
        },
        firstPrompt: [promptWithMentions(placed?.prompt ?? prompt, mentionFacts), brief]
          .filter(Boolean)
          .join('\n\n'),
        agentKind: agent,
        ...pickedPriority,
        // Sent with what is shown: that starts when no rule chooses (POD-59).
        ...(rulePreview ? { agentByRules: true } : {}),
        ...(draft.model !== AUTO ? { model: draft.model } : {}),
        ...(draft.effort !== AUTO ? { effort: draft.effort } : {}),
        ...(planMode ? { planMode } : {}),
        ...(requestedDriverId !== undefined ? { requestedDriverId } : {}),
        ...(credentialId !== undefined ? { credentialId } : {}),
      })
      // Keep prompt, attachments and ids until the authority has accepted the
      // draft vessel and its first session. The mutation and client-minted ids
      // make an ambiguous retry duplicate-safe.
      void started.settled.then((settled) => {
        const current = readFirstTaskDraft(uiState.get(FIRST_TASK_ACTIVATION_DRAFT_KEY))
        if (settled) {
          if (placed) dropHeldSecrets(uiState)
          if (current.createMutationId === launchDraft.createMutationId)
            clearFirstTaskDraft(uiState)
          return
        }
        // Never queued: the box still holds the text, unless something newer took it.
        const launchError = "Couldn't start the agent."
        if (current.createMutationId === launchDraft.createMutationId) {
          dropSentTask(uiState, launchDraft.createSessionId)
          setDraft({ ...launchDraft, launchError })
        } else giveBackSentTask(uiState, launchDraft, launchError)
        setBusy(false)
      })
      // First Flights: the task this first launch opens gets the list tip.
      if (first) noteFirstSend(uiState, started.issueId)
      setSelectedIssueId(started.issueId)
      setSelectedWorktree(selectedCheckout.path)
      // A signed-out harness opens on its terminal: the sign-in screen is the
      // first thing it shows, and the chat view has nothing to show until then.
      setPanelMode(started.sessionId, signInFirst ? 'native' : 'chat')
      setPane('A', started.sessionId)
      setView('workspace')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setBusy(false)
    }
  }

  const hasPrompt = draft.title.trim().length > 0
  const launchBlocked =
    busy ||
    saving ||
    draftLoading ||
    secret !== undefined ||
    // A launch that outran its uploads would create the mission with a brief
    // naming files that are still in flight.
    attachments.uploading ||
    !selectedRepo ||
    !selectedCheckout ||
    !placeId ||
    machineDenied ||
    !ready ||
    runMode.unavailable ||
    // The promptless path has no way to deliver uploaded files to the agent.
    (!draft.pendingIssueId && !hasPrompt && attachments.attachments.length > 0)

  /** What Start task and ⌘↵ do. Text starts the agent on that prompt in a draft
   *  issue (or resumes a mission a previous launch already created); no text
   *  starts a bare session. */
  const launch = (): void => {
    if (launchBlocked) return
    const asked = draft.pendingIssueId ? null : bareSecretCommand(draft.title)
    if (asked !== null) {
      setDraft(withoutCreateReservation({ ...draft, title: asked }))
      setSecret('')
    } else if (!draft.pendingIssueId && secretsIn(draft.title).length > 0) void launchWithSecrets()
    else launchNow()
  }

  /** The secrets go first, to the machine and the session id the start will use: the agent's first
   *  prompt then names files that are there. One that cannot be placed starts nothing. */
  const launchWithSecrets = async (): Promise<void> => {
    if (!selectedMachine) {
      // A sandbox is made by the start itself, so no machine can take the file before it.
      setError('A secret cannot be sent to a new cloud sandbox. Choose a machine, or remove it.')
      return
    }
    const ids = createIds()
    setBusy(true)
    setError(null)
    if (draft.launchError) setDraft({ ...draft, launchError: '' })
    const placed = await placeHeldSecrets(
      (input) => trpc.sessions.giveSecret.mutate(input),
      uiState,
      {
        text: draft.title.trim(),
        sessionId: ids.sessionId,
        machineId: asMachineId(selectedMachine.id),
      },
    )
    // Closed while it waited: that is a cancel, and the text is still in the box.
    if (!mounted.current) return
    if ('text' in placed) return launchNow({ ids, prompt: placed.text })
    setBusy(false)
    setError(placed.problem)
  }

  const launchNow = (placed?: Parameters<typeof start>[0]): void => {
    rememberLaunchPick(uiState, { machineId: placeId!, harness: agent }, draft)
    // The new task gets the room, as it did when New task folded the deck.
    uiState.set(FLIGHT_DECK_COLUMN_MODE_KEY, 'folded')
    if (draft.pendingIssueId || hasPrompt) start(placed)
    else startWithoutPrompt()
    onLaunched?.()
  }

  /**
   * SAVE FOR LATER: the same words as a task, with no agent. It is filed where
   * the board column it was opened from says, Backlog otherwise, and the screen
   * underneath comes back.
   */
  const canSave = !first && draft.title.trim().length > 0 && !draft.pendingIssueId
  const saveForLater = async (): Promise<void> => {
    const text = draft.title.trim()
    if (!canSave || busy || saving || attachments.uploading || !selectedRepo) return
    // Held files and secrets are handed to a session, and this makes none.
    if (attachments.attachments.length > 0 || secretsIn(text).length > 0) {
      setError('Files and secrets need an agent to go to. Start the task, or remove them first.')
      return
    }
    const title = promptTitle(text)
    setSaving(true)
    setError(null)
    let refocus = false
    try {
      const { id } = await issueWrites(trpc).create.mutate({
        repoPath: selectedCheckout?.path ?? selectedRepo.path,
        title,
        ...(text === title ? {} : { description: text }),
        ...pickedPriority,
        // What its words name is kept for the day it starts, when no box sets it.
        ...(mentionedLaunch(text).agent && draft.launchPicked
          ? {
              defaultAgent: agent,
              ...(draft.model !== AUTO ? { defaultModel: draft.model } : {}),
              ...(draft.effort !== AUTO ? { defaultEffort: draft.effort } : {}),
            }
          : {}),
        startNow: false,
      })
      // `create` files in Backlog; another column is a move after it.
      if (saveStage !== 'backlog')
        await issueWrites(trpc).update.mutate({ id, patch: { stage: saveStage } })
      // The words are a task now; the project and the agent stay chosen, and with
      // Create more the priority and the stage do too.
      setDraft({
        ...withoutCreateReservation(draft),
        title: '',
        returnedFrom: '',
        priority: createMore ? draft.priority : undefined,
      })
      toast.success(`Saved to ${ISSUE_STATUS_LABELS[saveStage]}`, {
        description: title,
        action: {
          label: 'Open',
          onClick: () => {
            setOpenIssueId(id)
            setView('issues')
          },
        },
      })
      if (createMore) refocus = true
      else onSaved?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't save the task.")
    } finally {
      if (mounted.current) {
        setSaving(false)
        if (refocus) focusField()
      }
    }
  }

  /** The coordinator prompt is one link away rather than on screen (POD-2079):
   *  most tasks are not epics, and the tip used to sit under every one of them. */
  const insertCoordinatorPrompt = (): void => {
    const current = draft.title.trimEnd()
    setDraft(
      withoutCreateReservation({
        ...draft,
        title: current ? `${current}\n\n${COORDINATOR_PROMPT}` : COORDINATOR_PROMPT,
      }),
    )
    requestAnimationFrame(() => {
      inputRef.current?.focusEnd()
    })
  }
  const words = countWords(draft.title)
  const launchNote = firstTaskLaunchNote({
    machineDenied,
    signInFirst,
    ready,
    hasCheckout: !!selectedCheckout,
    readiness,
    agentLabel: issueAgentLabel(agent),
    projectLabel: selectedRepo ? repoLabel(selectedRepo) : 'This project',
    machineLabel: cloud ? 'Cloud' : (selectedMachine?.name ?? 'this machine'),
  })

  /**
   * THE WHOLE EMPTY DECK TAKES A DROP (POD-1669).
   *
   * The well was the only thing listening, and on this screen the well is a
   * 46px line floating in the middle of a pane that is mostly air — so a file
   * dragged at "the box I am about to write in" landed on the DOCUMENT nine
   * times out of ten, and the browser's own default for that is to NAVIGATE to
   * the file: the shell, the draft and the launch in progress all replaced by a
   * PDF in a tab. The gesture was not merely ignored, it was destructive.
   *
   * So the pane is the target. The strip and the well still hold the result —
   * an attachment unfolds the box by the same rule a written prompt does.
   *
   * A LAUNCH IN FLIGHT REFUSES THE FILES BUT STILL SWALLOWS THE DROP. `busy` is
   * a mission already being created and `pendingIssueId` one already created and
   * waiting to be retried; neither can be given another attachment, since the
   * brief that names them is written once. Letting the event fall through to the
   * browser instead would answer "you cannot attach that right now" by throwing
   * the operator off the page mid-launch, so the default is cancelled either way
   * — the same reason the paperclip is disabled rather than absent.
   */
  const attaching = !busy && !draft.pendingIssueId && !draft.createIssueId
  const dragging = attaching && attachments.dragOver
  const paneDrop = {
    onDragOver: (event: React.DragEvent): void => {
      event.preventDefault()
      if (attaching) attachments.dropHandlers.onDragOver(event)
    },
    onDragLeave: attachments.dropHandlers.onDragLeave,
    onDrop: (event: React.DragEvent): void => {
      event.preventDefault()
      if (attaching) attachments.dropHandlers.onDrop(event)
    },
  }

  /** The chip text inside the box: muted ink for the parts that only describe. */
  const chip =
    'inline-flex h-7 max-w-full flex-none items-center gap-1.5 rounded-[7px] px-2 text-[12px] leading-none text-muted-foreground transition-colors hover:bg-accent hover:text-text-strong focus-visible:outline-2 focus-visible:outline-ring'

  return (
    <div
      data-testid="cold-start-deck"
      className="cold-start relative flex min-h-0 flex-1 flex-col font-sans"
      {...paneDrop}
    >
      {/* THE SCROLLER IS NOT THE DROP TARGET'S BOX (POD-1669). An absolutely
          positioned veil inside an `overflow-y-auto` element is laid out against
          the SCROLLED content, so the "drop here" frame would scroll with it.
          Splitting the two puts the veil over the pane. */}
      <div data-cold-start-bounds className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div data-cold-start-body className="cold-start-body">
          {/* WHERE IT LANDS, said once and quietly (POD-2079). The 33px question
              this replaced asked the operator something the box itself asks; the
              label only names the project, and the pill is how to change it. */}
          <h2 className="cold-start-head">
            {first ? 'First task in' : 'New task in'}
            <PropertyMenu
              typeahead
              trigger={
                <button
                  type="button"
                  data-pressable
                  aria-label={
                    selectedRepo ? `Project: ${repoLabel(selectedRepo)}` : 'Choose a project'
                  }
                  className="cold-start-project focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <Folder size={12} className="flex-none text-text-dim" aria-hidden="true" />
                  <span className="cold-start-project-name">
                    {selectedRepo ? repoLabel(selectedRepo) : 'a project'}
                  </span>
                  <ChevronDown size={11} className="flex-none text-text-dim" aria-hidden="true" />
                </button>
              }
              onOpenChange={onRepositoryPickerOpen}
              options={repoChoices.map((repo) => ({ value: repo.path, label: repoLabel(repo) }))}
              selectedValue={selectedRepo?.path}
              placeholder="Choose a project…"
              onSelect={selectRepo}
            />
          </h2>

          {/* The drop target is the PANE, not this box (POD-1669) — see
              `paneDrop`. What stays here is the chord and the paste. */}
          <fieldset
            ref={setRootEl}
            data-testid="cold-start-field"
            data-tip-anchor={FIRST_PROMPT_ANCHOR}
            className="cold-start-field relative min-w-0 overflow-hidden border-0 p-0"
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault()
                launch()
              } else if (
                !first &&
                (event.metaKey || event.ctrlKey) &&
                !event.shiftKey &&
                !event.altKey &&
                event.key.toLowerCase() === 's'
              ) {
                // Never the browser's "save this page", even with nothing written.
                event.preventDefault()
                if (!event.repeat) void saveForLater()
              }
            }}
          >
            {/* A file pasted here is attached, before the field can take its name as text. */}
            <div onPasteCapture={attachments.onPaste}>
              <MentionField
                ref={inputRef}
                label="What do you want to work on?"
                value={draft.title}
                onChange={writePrompt}
                intercept={(text, caret) => {
                  const taken = takeSecretCommand(text, caret)
                  if (!taken) return null
                  // The field is mid-edit; the form opens once it is done.
                  queueMicrotask(() => setSecret(taken.value))
                  return taken
                }}
                onQuery={setMentionQuery}
                options={mentions.options}
                chipOptions={chipOptions}
                refs={mentions.refs}
                applied={applied}
                placeholder="What should change, and why?"
                disabled={busy || Boolean(draft.pendingIssueId)}
                hidden={ghost}
                className="cold-start-input text-text-strong"
              />
            </div>
            {ghost && <FirstPromptGhost />}
            {attachments.attachments.length > 0 && (
              <div className="px-8 pb-3">
                <AttachmentStrip
                  attachments={attachments.attachments}
                  onRemove={attachments.remove}
                />
              </div>
            )}
            <input
              ref={attachments.fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={attachments.onFileInputChange}
            />
            {moreOpen && (
              <div id="new-task-more" data-testid="new-task-more" className="cold-start-more">
                <PropertyMenu
                  trigger={
                    <button
                      type="button"
                      data-pressable
                      aria-label={`Priority: P${priority}`}
                      className={chip}
                    >
                      <PriorityGlyph priority={priority} />
                      Priority P{priority}
                    </button>
                  }
                  options={PRIORITY_OPTIONS}
                  selectedValue={String(priority)}
                  onSelect={(value) =>
                    setDraft(withoutCreateReservation({ ...draft, priority: Number(value) }))
                  }
                />
                <PropertyMenu
                  trigger={
                    <button
                      type="button"
                      data-pressable
                      aria-label={`Stage when saved: ${ISSUE_STATUS_LABELS[saveStage]}`}
                      className={chip}
                    >
                      <StageGlyph stage={saveStage} />
                      Save to {ISSUE_STATUS_LABELS[saveStage]}
                    </button>
                  }
                  options={SAVE_STAGE_OPTIONS}
                  selectedValue={saveStage}
                  onSelect={(value) => setSaveStage(value as IssueStage)}
                />
                <span className="ml-auto inline-flex h-7 items-center gap-2 pr-1">
                  <Switch
                    id="new-task-create-more"
                    checked={createMore}
                    onCheckedChange={(checked) => setCreateMore(checked === true)}
                  />
                  <Label
                    htmlFor="new-task-create-more"
                    className="cursor-pointer font-normal type-secondary text-muted-foreground"
                  >
                    Create more
                  </Label>
                </span>
              </div>
            )}
            <div className="cold-start-foot">
              {/* ONE CHIP FOR THE HARNESS (POD-2079): `Codex GPT-6.1-Sol · Max`.
                  Agent, model and effort are still three menus, because they are
                  three decisions, but they read as one phrase with the parts that
                  only qualify it in a quieter ink. */}
              <span className={cn(chip, 'gap-0 px-0 hover:bg-transparent')}>
                <CapabilityAgentMenu
                  typeahead
                  trigger={
                    <HelpButton
                      type="button"
                      data-pressable
                      aria-label="Agent"
                      help={agentControlHelp(agent)}
                      className="inline-flex h-7 items-center gap-1.5 rounded-[7px] pr-1 pl-2 hover:text-text-strong focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {issueAgentIcon(agent, 13)}
                      {issueAgentLabel(agent)}
                    </HelpButton>
                  }
                  options={agentOptions}
                  setup={{ machineId: selectedMachine?.id, machines: targetMachines }}
                  selectedValue={agent}
                  onSelect={(nextAgent) => {
                    const kind = issueAgentKind(nextAgent) ?? agent
                    if (kind !== agent) setPickedRunMode(undefined)
                    setDraft(
                      withoutCreateReservation({
                        ...draft,
                        agent: kind,
                        launchPicked: true,
                      }),
                    )
                  }}
                />
                <ModelPicker
                  variant="inline"
                  allowFreeText={false}
                  agentKind={agent}
                  cloud={cloud}
                  machineId={selectedMachine?.id}
                  value={draft.model}
                  className="h-7 px-1 text-text-dim hover:text-text-strong"
                  onChange={(model) =>
                    setDraft(
                      withoutCreateReservation({
                        ...draft,
                        model,
                        effort: AUTO,
                        launchPickTouched: true,
                        launchPicked: true,
                      }),
                    )
                  }
                />
                <span className="text-text-dim" aria-hidden="true">
                  ·
                </span>
                <EffortPicker
                  variant="inline"
                  agentKind={agent}
                  cloud={cloud}
                  machineId={selectedMachine?.id}
                  model={draft.model}
                  value={draft.effort}
                  className="h-7 pr-2 pl-1 text-text-dim enabled:hover:text-text-strong"
                  onChange={(effort) =>
                    setDraft(
                      withoutCreateReservation({
                        ...draft,
                        effort,
                        launchPickTouched: true,
                        launchPicked: true,
                      }),
                    )
                  }
                />
              </span>
              {/* HOW THE AGENT RUNS (POD-7516), next to the harness it qualifies. */}
              {runMode.offered ? (
                <RunModeMenu
                  mode={runMode.mode}
                  harness={issueAgentLabel(agent)}
                  machine={selectedMachine?.name}
                  chatBlocked={runMode.chatBlocked}
                  onSelect={setPickedRunMode}
                  className={chip}
                />
              ) : null}
              {planOffered ? (
                <PlanModeMenu
                  value={draft.planMode}
                  onChange={(next) =>
                    setDraft(withoutCreateReservation({ ...draft, planMode: next }))
                  }
                  className={chip}
                />
              ) : null}
              {runMode.unavailable && (
                <span role="status" className="px-1 text-[11px] text-text-dim">
                  Chat is not available here. Pick CLI to start.
                </span>
              )}
              <PropertyMenu
                typeahead
                leading={
                  <CloudChoices
                    picker={picker}
                    value={cloud ? picker.place : undefined}
                    onSelect={() => selectMachine(CLOUD_PLACE)}
                  />
                }
                trigger={
                  <button type="button" data-pressable className={chip}>
                    {cloud ? (
                      <Cloud size={13} aria-hidden="true" />
                    ) : (
                      <Monitor size={13} className="flex-none text-text-dim" aria-hidden="true" />
                    )}
                    <span className="min-w-0 truncate">
                      {cloud ? 'Cloud' : (selectedMachine?.name ?? 'Choose machine')}
                    </span>
                  </button>
                }
                options={targetMachines.map((machine) => ({
                  value: machine.id,
                  label: `${machine.name}${
                    !authorized.has(machine.id)
                      ? ' (no access)'
                      : machinePresence(machine) === 'Online'
                        ? ''
                        : ` (${machinePresence(machine).toLowerCase()})`
                  }`,
                }))}
                selectedValue={placeId}
                placeholder="Choose a machine…"
                onSelect={selectMachine}
              />
              {placeId ? (
                <CredentialPicker
                  {...credentialInput}
                  onPick={setCredentialPick}
                  className={chip}
                />
              ) : null}
              <button
                type="button"
                data-pressable
                aria-label="Attach a file"
                title="Attach a file"
                disabled={busy || Boolean(draft.pendingIssueId) || Boolean(draft.createIssueId)}
                onClick={attachments.openFilePicker}
                className="inline-flex size-7 flex-none items-center justify-center rounded-[7px] text-text-dim transition-colors hover:bg-accent hover:text-text-strong focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Paperclip size={14} aria-hidden="true" />
              </button>
              {!first && (
                <button
                  type="button"
                  data-pressable
                  aria-expanded={moreOpen}
                  aria-controls="new-task-more"
                  disabled={busy || Boolean(draft.pendingIssueId)}
                  className={chip}
                  onClick={() => {
                    setMoreKept(!moreOpen)
                    setMoreHere(!moreOpen)
                  }}
                >
                  <SlidersHorizontal
                    size={13}
                    className="flex-none text-text-dim"
                    aria-hidden="true"
                  />
                  {moreOpen ? 'Less' : 'More'}
                </button>
              )}
              <div className="ml-auto flex flex-none items-center">
                {words > 0 && (
                  <span
                    data-testid="cold-start-words"
                    className="mr-2.5 font-mono text-[11px] text-text-dim tabular-nums"
                  >
                    {words} {words === 1 ? 'word' : 'words'}
                  </span>
                )}
                {/* A second action, so it is there once there is something to save. */}
                {canSave && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="mr-1.5 text-muted-foreground"
                    data-testid="cold-start-save"
                    aria-keyshortcuts={ariaShortcut('mod+s')}
                    pending={saving}
                    pendingLabel="Saving…"
                    disabled={busy || attachments.uploading || !selectedRepo}
                    onClick={() => void saveForLater()}
                  >
                    {saveStage === 'backlog'
                      ? 'Save for later'
                      : `Save to ${ISSUE_STATUS_LABELS[saveStage]}`}
                    <span aria-hidden="true" className="ml-1.5 inline-flex">
                      <Shortcut keys="mod+s" />
                    </span>
                  </Button>
                )}
                <button
                  type="button"
                  data-pressable
                  data-testid="cold-start-launch"
                  className="cold-start-launch btn-primary-rim"
                  // Empty, it still starts the agent with no prompt, but in the
                  // quiet secondary face: the empty box stays calm (POD-2079).
                  data-quiet={!hasPrompt && !draft.pendingIssueId ? 'true' : undefined}
                  disabled={launchBlocked}
                  onClick={launch}
                  aria-label={draft.pendingIssueId ? 'Retry starting work' : 'Start task'}
                  // Empty, this button opens the agent with no prompt — the
                  // words do not say so on their own.
                  title={
                    hasPrompt || draft.pendingIssueId
                      ? undefined
                      : `Start a ${issueAgentLabel(agent)} session in ${
                          selectedRepo ? repoLabel(selectedRepo) : 'this project'
                        } with no prompt`
                  }
                >
                  {busy ? (
                    <Spinner size={16} />
                  ) : (
                    <>
                      Start task
                      <span className="cold-start-launch-chord" aria-hidden="true">
                        {modChord('↵')}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {busy && (
              <div
                className="absolute inset-0 flex items-center justify-center bg-background/75 backdrop-blur-[2px]"
                role="status"
              >
                <div className="inline-flex items-center gap-2.5 rounded-lg bg-bar px-4 py-3 text-[12px] text-foreground shadow-[inset_0_0_0_1px_var(--border-strong),0_12px_30px_var(--carve-popover-near)]">
                  <Spinner size={16} />
                  Starting your task…
                </div>
              </div>
            )}
          </fieldset>

          {secret !== undefined && !busy && (
            <SecretForm
              held
              className="static mt-3 max-w-none shadow-none"
              initialValue={secret}
              give={async (name, source) => {
                holdSecret(uiState, name, source)
                return { text: secretMarker(name) }
              }}
              onDone={insertSecret}
              onCancel={closeSecret}
            />
          )}

          {/* THREE DEAD ENDS, THREE ANSWERS (POD-1469, POD-1582).
              UNAUTHORIZED IS NOT UNREADY, and it is stated first: no amount of
              agent setup makes a host you have no grant on runnable. NEITHER IS
              A MISSING CHECKOUT: the machine picker is the control that fixes
              that one, so name it. */}
          {launchNote ? <p className="cold-start-note">{launchNote}</p> : null}
          {promptPreview && ready && !busy && !draft.pendingIssueId && (
            <p className="cold-start-note" data-testid="cold-start-rules">
              {rulePreview ? (
                rulePreviewText(rulePreview, issueAgentLabel(agent))
              ) : (
                <>
                  {RULES_SKIPPED_TEXT}{' '}
                  <button
                    type="button"
                    data-pressable
                    className="underline underline-offset-2 hover:text-text-strong focus-visible:outline-2 focus-visible:outline-ring"
                    onClick={followRules}
                  >
                    Use my rules
                  </button>
                </>
              )}
            </p>
          )}
          {draft.pendingIssueId && !error && (
            <p className="cold-start-note">
              The task is saved. Podium is retrying the same task, so it cannot create a duplicate.
            </p>
          )}
          {error && (
            <div className="mt-3">
              <SetupError>{error} Your request and selections are still saved.</SetupError>
            </div>
          )}
          {!busy && !draft.pendingIssueId && !draft.title.includes(COORDINATOR_PROMPT) && (
            // Hidden, not removed, while the first-prompt tip shows: one tip at a time,
            // and on a narrow pane the tip card lands on this line.
            <p className="cold-start-tip" style={tipShowing ? { visibility: 'hidden' } : undefined}>
              Something big?{' '}
              <button
                data-pressable
                type="button"
                data-testid="cold-start-coordinator"
                onClick={insertCoordinatorPrompt}
                title="Adds a prompt that has the agent break the work into sub-issues and coordinate other sessions"
              >
                Try adding a coordinator prompt
              </button>
            </p>
          )}
        </div>
      </div>
      {/* One frame over the WHOLE deck, because that is what accepts the drop. */}
      {dragging && (
        <div className="pointer-events-none absolute inset-2.5 z-20 flex items-center justify-center rounded-[18px] border-2 border-dashed border-primary bg-primary/[0.07]">
          <span className="inline-flex items-center gap-2.5 rounded-lg bg-bar px-4 py-3 text-[12.5px] font-semibold text-text-strong shadow-[inset_0_0_0_1px_var(--border-strong),0_12px_30px_var(--carve-popover-near)]">
            <Paperclip size={14} className="text-primary" aria-hidden="true" />
            Drop files to attach
          </span>
        </div>
      )}
    </div>
  )
}
