import { Menu as MenuPrimitive } from '@base-ui/react/menu'
import { PLAN_MODE_CHOICES, planModeCopy, planModeHelp } from '@podium/client-core/values'
import type { PlanModeChoice } from '@podium/model/browser'
import { Check, ChevronDown, FastForward, Hammer, ListChecks } from 'lucide-react'
import type { JSX } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { HelpButton } from '@/lib/ControlHelp'
import { MENU_HEADER } from '@/lib/menu-surface'
import { cn } from '@/lib/utils'

const ICON = { off: Hammer, review: ListChecks, auto: FastForward } as const

/**
 * WHETHER THE AGENT PLANS BEFORE IT BUILDS (POD-120): one chip and its menu, in the chat's
 * composer and wherever an agent is started. While it plans, the chip wears the primary tint, so
 * nobody wonders why the agent changes no files.
 */
export function PlanModeMenu({
  value,
  onChange,
  inSession = false,
  pending = false,
  className,
}: {
  value: PlanModeChoice
  onChange: (value: PlanModeChoice) => void
  /** A running session's: the choice applies from the next message. */
  inSession?: boolean
  /** A change is on its way; the chip already shows it. */
  pending?: boolean
  className?: string
}): JSX.Element {
  const Icon = ICON[value]
  const { label } = planModeCopy(value)
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        render={
          <HelpButton
            type="button"
            data-pressable
            data-testid="plan-mode"
            data-plan-mode={value}
            aria-label={`Plan mode: ${label}`}
            aria-busy={pending}
            disabled={pending}
            help={planModeHelp(value, inSession)}
            className={cn(
              'inline-flex flex-none items-center gap-1.5 whitespace-nowrap',
              className,
              value !== 'off' &&
                'bg-primary/12 text-text-strong hover:bg-primary/18 aria-expanded:bg-primary/18',
            )}
          >
            <Icon
              size={13}
              className={cn('flex-none', value === 'off' ? 'text-text-faint' : 'text-primary')}
              aria-hidden="true"
            />
            {label}
            <ChevronDown size={12} className="flex-none opacity-70" aria-hidden="true" />
          </HelpButton>
        }
      />
      <DropdownMenuContent align="start" className="w-[300px]">
        <div className={`${MENU_HEADER} px-[5px] pt-[2px]`}>
          <span className="uppercase">Before it builds</span>
        </div>
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => {
            if (next !== value) onChange(next as PlanModeChoice)
          }}
        >
          {PLAN_MODE_CHOICES.map((choice) => {
            const RowIcon = ICON[choice.value]
            return (
              <MenuPrimitive.RadioItem
                key={choice.value}
                value={choice.value}
                // Radio rows keep their menu open by default; a pick here is the whole job.
                closeOnClick
                data-pressable
                data-testid={`plan-mode-${choice.value}`}
                className="group/plan flex w-full cursor-pointer items-start gap-2.5 rounded-md px-2 py-2 text-left outline-none select-none hover:bg-hairline-soft focus:bg-hairline-soft data-checked:bg-primary/12"
              >
                <RowIcon
                  size={15}
                  className="mt-px flex-none text-text-dim group-data-checked/plan:text-primary"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="block type-primary font-semibold text-text-strong">
                    {choice.title}
                  </span>
                  <span className="mt-0.5 block type-secondary leading-[1.45] text-text-dim">
                    {choice.description}
                  </span>
                </span>
                <MenuPrimitive.RadioItemIndicator className="mt-px flex-none text-text-strong">
                  <Check size={14} aria-hidden="true" />
                </MenuPrimitive.RadioItemIndicator>
              </MenuPrimitive.RadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
