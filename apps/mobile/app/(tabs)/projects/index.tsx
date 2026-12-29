import { deferredUntilFirstRoute } from '../../../src/client/deferred-tab'
import { ProjectsScreen } from '../../../src/screens/ProjectsScreen'

// Off screen at launch, this tab renders after the first route's layout (POD-2666).
export default deferredUntilFirstRoute(ProjectsScreen)
