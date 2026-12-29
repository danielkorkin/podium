import { formatAppError } from '@podium/client-core/app-error'
import {
  askMachine,
  isMachineQueryError,
  machineQueryReasonText,
} from '@podium/client-core/machine-queries'
import { GITHUB_PROJECT_INTAKE_DRAFT_KEY } from '@podium/client-core/ui-state'
import type { MachineFacts } from '@podium/model'
import { isAbsoluteMachinePath } from '@podium/model'
import { joinMachinePath, machinePresence } from '@podium/model/browser'
import type { GitHubCliStatusWire, GitHubRepositoryWire } from '@podium/protocol'
import { MACHINE_QUERY_KINDS } from '@podium/protocol'
import { Check, Copy, Download, ExternalLink, GitFork, RefreshCw, Search } from 'lucide-react'
import type { JSX } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states'
import { useSettingsDraft } from '@/features/settings/readers'
import { useSettingsClient } from '@/features/settings/stable-access'
import { FolderTrustNotice } from './folder-trust-notice'
import { SetupBusyOverlay, SetupError } from './SetupFeedback'

type IntakeMachine = Pick<
  MachineFacts,
  'id' | 'name' | 'online' | 'onlineKnown' | 'lastSeenAt' | 'inventory'
>
type Draft = { query: string; repository: string; destination: string }

const serializeDraft = (draft: Draft): string => JSON.stringify(draft)
const emptyDraft: Draft = { query: '', repository: '', destination: '' }

function readDraft(raw: string | null): Draft {
  if (!raw) return emptyDraft
  try {
    const value = JSON.parse(raw) as Partial<Draft>
    return {
      query: typeof value.query === 'string' ? value.query : '',
      repository: typeof value.repository === 'string' ? value.repository : '',
      destination: typeof value.destination === 'string' ? value.destination : '',
    }
  } catch {
    return emptyDraft
  }
}

function repoFolder(repository: string): string {
  return repository.split('/').pop() ?? 'repository'
}

export function GitHubProjectIntake({
  machine,
  homePath,
  onClone,
}: {
  machine: IntakeMachine | undefined
  homePath: string | undefined
  onClone: (repository: string, destination: string) => Promise<void>
}): JSX.Element {
  const { trpc, uiState } = useSettingsClient()
  const [draft, setDraft] = useSettingsDraft(
    GITHUB_PROJECT_INTAKE_DRAFT_KEY,
    readDraft,
    serializeDraft,
  )
  const [status, setStatus] = useState<GitHubCliStatusWire | null>(null)
  const [repositories, setRepositories] = useState<GitHubRepositoryWire[]>([])
  const [checking, setChecking] = useState(false)
  const [cloning, setCloning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const request = useRef<AbortController | null>(null)

  const machineId = machine?.id
  const machineOnline = machine?.online === true
  const ghInventory = machine?.inventory?.tools.find((tool) => tool.name === 'gh')
  const knownMissing = ghInventory?.installed === false

  const refresh = useCallback(
    async (force = false) => {
      if (!machineId || (!machineOnline && !force)) return
      if (knownMissing && !force) {
        setStatus({ state: 'missing' })
        setRepositories([])
        return
      }
      request.current?.abort()
      const current = new AbortController()
      request.current = current
      setChecking(true)
      setError(null)
      try {
        const result = await askMachine(
          trpc,
          MACHINE_QUERY_KINDS.githubList,
          machineId,
          {},
          { signal: current.signal },
        )
        if (current.signal.aborted) return
        setStatus(result.status)
        setRepositories(result.repositories ?? [])
        setError(result.error ?? null)
      } catch (cause) {
        if (current.signal.aborted) return
        setStatus(null)
        setRepositories([])
        setError(
          isMachineQueryError(cause)
            ? (machineQueryReasonText(cause, machine?.name ?? machineId) ?? null)
            : formatAppError(cause, 'Could not check GitHub CLI'),
        )
      } finally {
        if (request.current === current) setChecking(false)
      }
    },
    [knownMissing, machineId, machineOnline, machine?.name, trpc],
  )

  useEffect(() => {
    setStatus(null)
    setRepositories([])
    void refresh()
    return () => {
      request.current?.abort()
    }
  }, [refresh])

  useEffect(() => {
    const refreshAfterRecovery = (): void => {
      void refresh(true)
    }
    window.addEventListener('focus', refreshAfterRecovery)
    return () => window.removeEventListener('focus', refreshAfterRecovery)
  }, [refresh])

  const filtered = useMemo(() => {
    const query = draft.query.trim().toLocaleLowerCase()
    if (!query) return repositories
    return repositories.filter((repo) =>
      `${repo.nameWithOwner} ${repo.description ?? ''}`.toLocaleLowerCase().includes(query),
    )
  }, [draft.query, repositories])

  const selected = repositories.find((repo) => repo.nameWithOwner === draft.repository)
  const canClone =
    machine?.online === true &&
    status?.state === 'ready' &&
    selected !== undefined &&
    isAbsoluteMachinePath(draft.destination.trim())

  function selectRepository(repository: GitHubRepositoryWire): void {
    const same = repository.nameWithOwner === draft.repository
    const destination =
      same && draft.destination
        ? draft.destination
        : homePath
          ? joinMachinePath(homePath, 'podium-repos', repoFolder(repository.nameWithOwner))
          : draft.destination
    setDraft({ ...draft, repository: repository.nameWithOwner, destination })
  }

  async function clone(): Promise<void> {
    if (!canClone || !selected) return
    setCloning(true)
    setError(null)
    try {
      await onClone(selected.nameWithOwner, draft.destination.trim())
      uiState?.set(GITHUB_PROJECT_INTAKE_DRAFT_KEY, null)
    } catch (cause) {
      setError(formatAppError(cause, 'Could not clone repository'))
      setCloning(false)
    }
  }

  async function copySignIn(): Promise<void> {
    try {
      await navigator.clipboard.writeText('gh auth login')
      setCopied(true)
    } catch {
      setError('Copy failed. Run “gh auth login” in a terminal on this machine.')
    }
  }

  if (!machine) {
    return <EmptyState title="Choose a machine">It clones the repository from GitHub.</EmptyState>
  }
  if (machinePresence(machine) !== 'Online') {
    return (
      <EmptyState
        title={`${machine.name} is offline`}
        action={
          <Button
            size="sm"
            variant="outline"
            onClick={() => void refresh(true)}
            disabled={checking}
          >
            Try again
          </Button>
        }
      >
        Start Podium on it and try again. Your GitHub selection is saved.
      </EmptyState>
    )
  }

  const unavailable = checking || status?.state !== 'ready'

  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy={checking || cloning}>
      {(status?.state === 'missing' || (status === null && knownMissing)) && (
        <div className="border-t border-border-strong px-6 py-4">
          <p className="type-primary font-medium text-text-strong">GitHub CLI is not installed</p>
          <p className="mt-1 type-secondary text-pretty text-muted-foreground">
            Install <code>gh</code> on {machine.name}, then check again. Your repository search and
            destination stay saved.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              href="https://cli.github.com/"
              target="_blank"
              rel="noreferrer"
              data-pressable
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              Install GitHub CLI <ExternalLink aria-hidden="true" />
            </a>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void refresh(true)}
              disabled={checking}
            >
              <RefreshCw aria-hidden="true" /> {checking ? 'Checking…' : 'Check again'}
            </Button>
          </div>
        </div>
      )}

      {status?.state === 'logged-out' && (
        <div className="border-t border-border-strong px-6 py-4">
          <p className="type-primary font-medium text-text-strong">Sign in to GitHub CLI</p>
          <p className="mt-1 type-secondary text-pretty text-muted-foreground">
            Run this on {machine.name}. It opens GitHub’s browser sign-in. Podium uses that sign-in
            and never stores your token.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div className="flex min-w-60 flex-1 items-center gap-2 rounded-lg border border-border-strong bg-background py-1 pr-1 pl-3">
              <code className="min-w-0 flex-1 font-mono type-primary text-foreground select-all">
                gh auth login
              </code>
              <Button size="sm" variant="ghost" onClick={() => void copySignIn()}>
                <Copy aria-hidden="true" /> {copied ? 'Copied' : 'Copy sign-in command'}
              </Button>
            </div>
            <Button variant="outline" onClick={() => void refresh(true)} disabled={checking}>
              <RefreshCw aria-hidden="true" /> {checking ? 'Checking…' : 'Check again'}
            </Button>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-border-strong px-6 py-3">
        <Search size={16} className="flex-none text-text-faint" aria-hidden="true" />
        <Input
          aria-label="Search GitHub repositories"
          aria-disabled={unavailable}
          readOnly={unavailable}
          placeholder={checking ? 'Checking GitHub…' : 'Search accessible repositories'}
          value={draft.query}
          onChange={(event) => setDraft({ ...draft, query: event.currentTarget.value })}
        />
        {status?.state === 'ready' && (
          <span className="shrink-0 type-secondary text-muted-foreground">
            {status.login ? `Signed in as ${status.login}` : 'Signed in'}
          </span>
        )}
      </div>

      <div
        className="min-h-24 flex-1 overflow-y-auto border-t border-border-strong"
        aria-disabled={unavailable}
      >
        {unavailable && (
          <div role="status" className="flex h-full flex-col justify-center">
            {checking ? (
              <LoadingState label="Checking GitHub…" />
            ) : error && status === null ? (
              <ErrorState
                title="Could not list repositories"
                size="sm"
                onRetry={() => void refresh(true)}
              >
                {error}
              </ErrorState>
            ) : (
              <EmptyState title="Your repositories appear here" size="sm">
                {status?.state === 'missing'
                  ? 'Install GitHub CLI so Podium can list them.'
                  : 'Sign in to GitHub CLI so Podium can list and clone them.'}
              </EmptyState>
            )}
          </div>
        )}
        {status?.state === 'ready' && !checking && filtered.length === 0 && (
          <EmptyState
            size="sm"
            title={
              repositories.length === 0
                ? 'No accessible repositories found.'
                : 'No repositories match your search.'
            }
          />
        )}
        {status?.state === 'ready' &&
          filtered.map((repo) => {
            const active = draft.repository === repo.nameWithOwner
            return (
              <Button
                key={repo.nameWithOwner}
                variant="ghost"
                className="h-auto w-full justify-start gap-2 rounded-none px-6 py-2 text-left font-normal aria-pressed:bg-wash"
                aria-pressed={active}
                onClick={() => selectRepository(repo)}
              >
                {active ? (
                  <Check className="text-foreground" aria-hidden="true" />
                ) : (
                  <GitFork className="text-text-faint" aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate type-primary font-medium">
                    {repo.nameWithOwner}
                  </span>
                  {repo.description && (
                    <span className="block truncate type-secondary text-muted-foreground">
                      {repo.description}
                    </span>
                  )}
                </span>
                {repo.isPrivate && <Badge variant="outline">private</Badge>}
              </Button>
            )
          })}
      </div>

      <div className="border-t border-border-strong px-6 py-4">
        <label
          htmlFor="github-clone-destination"
          className="type-secondary font-medium text-foreground"
        >
          Where should Podium keep it?
        </label>
        <div className="mt-2 flex gap-2 max-sm:flex-col">
          <Input
            id="github-clone-destination"
            aria-label={`Clone destination on ${machine.name}`}
            aria-describedby="github-clone-destination-trust"
            aria-disabled={unavailable}
            readOnly={unavailable}
            value={draft.destination}
            placeholder="Full path of the new folder"
            className="font-mono"
            onChange={(event) => setDraft({ ...draft, destination: event.currentTarget.value })}
          />
          <Button disabled={!canClone || cloning} onClick={() => void clone()}>
            <Download aria-hidden="true" />{' '}
            {cloning ? 'Preparing…' : selected ? 'Clone repository' : 'Choose a repository'}
          </Button>
        </div>
        <FolderTrustNotice id="github-clone-destination-trust" />
        {error && status !== null && (
          <div className="mt-3">
            <SetupError>{error}</SetupError>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void refresh(true)}
              disabled={checking}
            >
              Try again
            </Button>
          </div>
        )}
      </div>
      {cloning && (
        <SetupBusyOverlay
          title="Cloning this repository…"
          detail={`Podium is cloning ${selected?.nameWithOwner ?? 'the repository'} into ${draft.destination}.`}
        />
      )}
    </div>
  )
}
