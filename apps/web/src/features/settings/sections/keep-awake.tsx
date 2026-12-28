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
  const lid = keepAwake.enabled && keepAwake.lid
  const lidOnBattery = lid && keepAwake.onBattery && keepAwake.lidOnBattery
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
      <fieldset
        disabled={!keepAwake.enabled}
        aria-disabled={!keepAwake.enabled}
        aria-label="Lid"
        className="m-0 min-w-0 border-0 p-0 disabled:opacity-50"
      >
        <Row
          setting="keepAwake.lid"
          label="Stay awake with the lid closed"
          tag="Not recommended"
          description="Untested: it may not keep the Mac awake, or may not let it sleep again afterwards. Never put the Mac in a bag with this on. Applies only while plugged in, and must start before the lid closes."
        >
          <Switch
            aria-label="Stay awake with the lid closed"
            checked={keepAwake.lid}
            onCheckedChange={(lid) => change({ lid })}
          />
        </Row>
      </fieldset>
      <fieldset
        disabled={!lid}
        aria-disabled={!lid}
        aria-label="Lid limit"
        className="m-0 min-w-0 border-0 p-0 disabled:opacity-50"
      >
        <NumberRow
          setting="keepAwake.lidMaxHours"
          label="Lid closed: let it sleep after"
          description="It also sleeps if it gets hot or its heat cannot be read."
          min={1}
          max={24}
          unit="hours"
          value={keepAwake.lidMaxHours}
          onChange={(value) => change({ lidMaxHours: Math.round(value ?? 4) })}
        />
      </fieldset>
      <fieldset
        disabled={!lid || !keepAwake.onBattery}
        aria-disabled={!lid || !keepAwake.onBattery}
        aria-label="Lid on battery"
        className="m-0 min-w-0 border-0 p-0 disabled:opacity-50"
      >
        <Row
          setting="keepAwake.lidOnBattery"
          label="Also on battery with the lid closed"
          tag="Not recommended"
          description="Untested. Needs “Also on battery” above."
        >
          <Switch
            aria-label="Also on battery with the lid closed"
            checked={keepAwake.lidOnBattery}
            onCheckedChange={(lidOnBattery) => change({ lidOnBattery })}
          />
        </Row>
      </fieldset>
      <fieldset
        disabled={!lidOnBattery}
        aria-disabled={!lidOnBattery}
        aria-label="Lid battery limits"
        className="m-0 min-w-0 border-0 p-0 disabled:opacity-50"
      >
        <NumberRow
          setting="keepAwake.lidMinBatteryPct"
          label="Lid closed on battery: let it sleep below"
          min={10}
          max={95}
          unit="%"
          value={keepAwake.lidMinBatteryPct}
          onChange={(value) => change({ lidMinBatteryPct: Math.round(value ?? 50) })}
        />
        <NumberRow
          setting="keepAwake.lidBatteryMaxHours"
          label="Lid closed on battery: let it sleep after"
          min={1}
          max={12}
          unit="hours"
          value={keepAwake.lidBatteryMaxHours}
          onChange={(value) => change({ lidBatteryMaxHours: Math.round(value ?? 1) })}
        />
      </fieldset>
    </Section>
  )
})
