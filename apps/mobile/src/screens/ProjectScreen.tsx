import { useLocalSearchParams } from 'expo-router'
import { ScrollView } from 'react-native'
import { ListGroup, ListRow, ScreenBody } from '../components/kit'
import { PlaceRows } from '../components/kit/PlaceRows'
import { NewWorkButton } from '../components/NewWorkButton'
import { Screen } from '../components/Screen'
import { useContentBottomInset } from '../hooks/useContentBottomInset'
import { useProjects } from './project-list'

/** One project: the way to its pull requests, issues and files. */
export function ProjectScreen() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>()
  const project = useProjects().find(({ id }) => id === projectId)
  const bottom = useContentBottomInset()
  const at = (path: string) => `/projects/${encodeURIComponent(projectId)}/${path}`
  return (
    <Screen title={project?.name ?? 'Project'} underHeader>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: bottom }}
      >
        <ScreenBody>
          <NewWorkButton
            renderTrigger={(open) => (
              <ListGroup>
                <ListRow title="New task" acts onPress={() => open()} />
              </ListGroup>
            )}
          />
          <PlaceRows
            title="GitHub"
            links={[
              { place: 'pullRequests', href: at('pull-requests') },
              { place: 'githubIssues', href: at('github-issues') },
              { place: 'branches', href: at('branches') },
            ]}
          />
          <PlaceRows
            title="Files"
            links={[
              { place: 'files', href: at('files') },
              { place: 'changes', href: at('changes') },
              { place: 'commits', href: at('commits') },
            ]}
          />
        </ScreenBody>
      </ScrollView>
    </Screen>
  )
}
