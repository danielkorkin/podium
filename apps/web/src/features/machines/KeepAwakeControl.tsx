import { useCommands } from '@podium/client-core/react'
import type { HostKeepAwakeView } from '@podium/client-core/values'
import type { JSX } from 'react'
import { useEffect, useState } from 'react'
import { useHeaderActions, usePoolKeepAwakeEnabled } from '@/app/header-data'
import type { Trpc } from '@/app/trpc'
import { Switch } from '@/components/ui/switch'

/**
 * The machine panel's sleep section (POD-128): what this Mac does now, and the switch.
 *
 * The switch is the workspace's one keep-awake setting, the same as in Settings → Machines, so it
 * says that it covers every Mac. Only those who may change that setting get it.
 */
export function KeepAwakeControl({ view }: { view: HostKeepAwakeView }): JSX.Element {
  const { trpc, setView, setSettingsTab } = useHeaderActions()
  const { setInstancePreferences } = useCommands<Trpc>().preferences
  const enabled = usePoolKeepAwakeEnabled()
  const [permitted, setPermitted] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    trpc.settings.viewer
      .query()
      .then((viewer) => {
        if (current) setPermitted(viewer.permitted['records.instancePreferences.edit'] === true)
      })
      // Unknown means no switch; the state stays readable.
      .catch(() => {})
    return () => {
      current = false
    }
  }, [trpc])

  const change = (next: boolean): void => {
    setError(null)
    setInstancePreferences({ 'keepAwake.enabled': next }).catch((reason: unknown) =>
      setError(reason instanceof Error ? reason.message : String(reason)),
    )
  }

  return (
    <div className="hp-section" data-testid="keep-awake" data-state={view.state}>
      <div className="flex items-center justify-between gap-2.5 text-[11px]">
        <span>Keep Macs awake while agents work</span>
        {permitted && enabled !== undefined && (
          <Switch
            size="sm"
            aria-label="Keep Macs awake while agents work"
            checked={enabled}
            onCheckedChange={change}
          />
        )}
      </div>
      <div className="hp-dim-line mt-0.5" role="status">
        {view.label}
      </div>
      {permitted && (
        <div className="hp-dim-line">
          {'Applies to every Mac in the workspace. '}
          <button
            data-pressable
            type="button"
            className="hp-link"
            onClick={() => {
              setSettingsTab('machines')
              setView('settings')
            }}
          >
            Sleep settings
          </button>
        </div>
      )}
      {error && (
        <div className="hp-dim-line text-destructive" role="alert">
          Not saved: {error}
        </div>
      )}
    </div>
  )
}
