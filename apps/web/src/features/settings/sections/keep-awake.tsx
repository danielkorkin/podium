import type { PodiumSettings } from '@podium/runtime'
import { observer } from 'mobx-react-lite'
import type { JSX } from 'react'
import { Switch } from '@/components/ui/switch'
import { NumberRow, Row, Section } from './shared'

/** Whether Macs stay awake while agents work, across the workspace. */
export const KeepAwakeSection = observer(function KeepAwakeSection({
  settings,
  patch,
}: {
  settings: PodiumSettings
  patch: (p: Partial<PodiumSettings>) => void
}): JSX.Element {
  const keepAwake = settings.keepAwake
  const change = (next: Partial<PodiumSettings['keepAwake']>): void =>
    patch({ keepAwake: { ...keepAwake, ...next } })
  return (
    <Section
      title="Sleep"
      hint="Applies to every Mac in the workspace. Closing a MacBook’s lid can still put it to sleep."
    >
      <Row
        setting="keepAwake.enabled"
        label="Keep Macs awake while agents work"
        description="The display still turns off. The Mac sleeps as usual once agents stop."
      >
        <Switch
          aria-label="Keep Macs awake while agents work"
          checked={keepAwake.enabled}
          onCheckedChange={(enabled) => change({ enabled })}
        />
      </Row>
      <fieldset
        disabled={!keepAwake.enabled}
        aria-disabled={!keepAwake.enabled}
        aria-label="Sleep limits"
        className="m-0 min-w-0 border-0 p-0 disabled:opacity-50"
      >
        <NumberRow
          setting="keepAwake.maxTurnHours"
          label="Ignore a turn after"
          description="An agent working longer than this without finishing is treated as stuck."
          min={1}
          max={72}
          unit="hours"
          value={keepAwake.maxTurnHours}
          onChange={(value) => change({ maxTurnHours: Math.round(value ?? 8) })}
        />
        <Row
          setting="keepAwake.onBattery"
          label="Also on battery"
          description="Off keeps a Mac awake only while it is plugged in."
        >
          <Switch
            aria-label="Also on battery"
            checked={keepAwake.onBattery}
            onCheckedChange={(onBattery) => change({ onBattery })}
          />
        </Row>
      </fieldset>
      <fieldset
        disabled={!keepAwake.enabled || !keepAwake.onBattery}
        aria-disabled={!keepAwake.enabled || !keepAwake.onBattery}
        aria-label="Battery limit"
        className="m-0 min-w-0 border-0 p-0 disabled:opacity-50"
      >
        <NumberRow
          setting="keepAwake.minBatteryPct"
          label="Let it sleep below"
          description="On battery, the charge at which a Mac may sleep even if agents are working."
          min={10}
          max={95}
          unit="%"
          value={keepAwake.minBatteryPct}
          onChange={(value) => change({ minBatteryPct: Math.round(value ?? 40) })}
        />
      </fieldset>
    </Section>
  )
})
