import { SegmentedControl } from '@/components/ui/segmented'
import { MEMBER_ROLE_OPTIONS } from './members-data'

/** Selecting a role opens confirmation; it must not announce a save yet. */
export function MemberRoleControl({
  value,
  onChange,
  disabled = false,
}: {
  value: string
  onChange: (role: 'member' | 'admin') => void
  disabled?: boolean
}) {
  return (
    <SegmentedControl
      size="sm"
      label="Role"
      value={value}
      options={MEMBER_ROLE_OPTIONS}
      disabled={disabled}
      onValueChange={(role) => onChange(role as 'member' | 'admin')}
    />
  )
}
