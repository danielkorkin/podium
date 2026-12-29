import type { FeatureId } from '@podium/protocol'
import type { ComponentType } from 'react'
import { ScrollView } from 'react-native'
import { useFeature } from '../client/use-feature'
import { EmptyState } from '../components/kit'
import { Screen } from '../components/Screen'
import { PLACES, type Place, type PlaceName } from '../navigation/places'

/** The route of a screen that another task builds. See `navigation/places`. */
export function placeholder(name: PlaceName): ComponentType {
  const place: Place = PLACES[name]
  function PlaceholderScreen() {
    return (
      <Screen title={place.title} underHeader>
        <ScrollView contentInsetAdjustmentBehavior="automatic">
          <EmptyState
            icon={place.icon}
            title={`${place.title} is not on the phone yet`}
            body={`${place.about} For now, open it in Podium on your computer.`}
          />
        </ScrollView>
      </Screen>
    )
  }
  const Shown = place.feature
    ? behind(place.feature, place.title, PlaceholderScreen)
    : PlaceholderScreen
  return Shown
}

/** A route behind a Labs flag can still be reached by a link; say why it is empty. */
export function behind(feature: FeatureId, title: string, Shown: ComponentType): ComponentType {
  return function BehindLabs() {
    if (useFeature(feature)) return <Shown />
    return (
      <Screen title={title} underHeader>
        <ScrollView contentInsetAdjustmentBehavior="automatic">
          <EmptyState
            title={`${title} is turned off`}
            body="An admin can turn it on in Settings, then Labs, on the computer."
          />
        </ScrollView>
      </Screen>
    )
  }
}
