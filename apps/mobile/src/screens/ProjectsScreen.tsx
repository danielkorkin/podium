import { useRouter } from 'expo-router'
import { ScrollView } from 'react-native'
import { Folder } from '../components/icons'
import { EmptyState, ListGroup, ListRow, ROW_INSET, ScreenBody } from '../components/kit'
import { PlaceRows } from '../components/kit/PlaceRows'
import { Screen } from '../components/Screen'
import { useSettingsAction } from '../components/settings-action'
import { useContentBottomInset } from '../hooks/useContentBottomInset'
import { useProjects } from './project-list'

/** PROJECTS: each project with what belongs to it, then what works across all of them. */
export function ProjectsScreen() {
  const router = useRouter()
  const projects = useProjects()
  const bottom = useContentBottomInset()
  const settings = useSettingsAction()
  return (
    <Screen large title="Projects" actions={settings}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: bottom }}
      >
        <ScreenBody>
          {projects.length === 0 ? (
            <EmptyState
              icon={Folder}
              title="No projects yet"
              body="Add a project in Podium on your computer and it appears here."
            />
          ) : (
            <ListGroup inset={ROW_INSET.icon}>
              {projects.map(({ id, name }) => (
                <ListRow
                  key={id}
                  icon={Folder}
                  title={name}
                  onPress={() => router.push(`/projects/${encodeURIComponent(id)}` as never)}
                />
              ))}
            </ListGroup>
          )}
          <PlaceRows
            title="Every project"
            links={[
              { place: 'automations', href: '/automations' },
              { place: 'workflows', href: '/workflows' },
              { place: 'memory', href: '/settings/memory' },
              { place: 'prompts', href: '/settings/prompts' },
            ]}
          />
        </ScreenBody>
      </ScrollView>
    </Screen>
  )
}
