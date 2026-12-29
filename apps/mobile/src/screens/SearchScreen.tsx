import { useRouter } from 'expo-router'
import { useState } from 'react'
import { ScrollView } from 'react-native'
import { KanbanSquare, Rows3, Search, Settings } from '../components/icons'
import { ListGroup, ListRow, ROW_INSET, ScreenBody } from '../components/kit'
import { Screen } from '../components/Screen'
import { SearchField } from '../components/SearchField'
import { useContentBottomInset } from '../hooks/useContentBottomInset'

/**
 * SEARCH, as far as the shell goes: it hands the words to the lists that can already search.
 * POD-181 replaces the body with results for tasks, sessions, pull requests and settings.
 */
export function SearchScreen() {
  const router = useRouter()
  const bottom = useContentBottomInset()
  const [query, setQuery] = useState('')
  const words = query.trim()
  return (
    <Screen large title="Search">
      <SearchField placeholder="Tasks and sessions" value={query} onChange={setQuery} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: bottom }}
      >
        <ScreenBody>
          {words ? (
            <ListGroup inset={ROW_INSET.icon}>
              <ListRow
                icon={Search}
                title={`Find “${words}” on Work`}
                onPress={() =>
                  router.navigate({ pathname: '/work', params: { workQuery: words } } as never)
                }
              />
            </ListGroup>
          ) : (
            <ListGroup title="Go to" inset={ROW_INSET.icon}>
              <ListRow icon={Rows3} title="Work" onPress={() => router.navigate('/work')} />
              <ListRow
                icon={KanbanSquare}
                title="Tasks"
                onPress={() => router.navigate('/issues')}
              />
              <ListRow icon={Settings} title="Settings" onPress={() => router.push('/settings')} />
            </ListGroup>
          )}
        </ScreenBody>
      </ScrollView>
    </Screen>
  )
}
