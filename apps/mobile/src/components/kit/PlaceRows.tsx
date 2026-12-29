import { useRouter } from 'expo-router'
import { useFeature } from '../../client/use-feature'
import { developmentScreens } from '../../lib/development-screens'
import { PLACES, type Place, type PlaceName } from '../../navigation/places'
import { ListGroup, ListRow, ROW_INSET } from './List'

export interface PlaceLink {
  place: PlaceName
  /** The route, such as "/settings/memory". */
  href: string
  /** A count or short state at the end of the row. */
  value?: string
}

/**
 * A group of rows that open screens from `navigation/places`. Rows behind a Labs flag that is off
 * are left out, and so are rows whose screen is not built, except in development builds. With
 * nothing left the group is not drawn at all.
 */
export function PlaceRows({
  title,
  footer,
  links,
}: {
  title?: string
  footer?: string
  links: readonly PlaceLink[]
}) {
  const automations = useFeature('automations')
  const workflows = useFeature('workflows')
  const router = useRouter()
  const on = { automations, workflows } as Partial<Record<string, boolean>>
  const shown = links.filter(({ place }) => {
    const { feature, soon }: Place = PLACES[place]
    return (!feature || on[feature] === true) && (!soon || developmentScreens)
  })
  return (
    <ListGroup inset={ROW_INSET.icon} {...(title ? { title } : {})} {...(footer ? { footer } : {})}>
      {shown.map(({ place, href, value }) => (
        <ListRow
          key={href}
          icon={PLACES[place].icon}
          title={PLACES[place].title}
          {...(value ? { value } : {})}
          onPress={() => router.push(href as never)}
        />
      ))}
    </ListGroup>
  )
}
