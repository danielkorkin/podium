import { deferredUntilFirstRoute } from '../../../src/client/deferred-tab'
import { SearchScreen } from '../../../src/screens/SearchScreen'

// Off screen at launch, this tab renders after the first route's layout (POD-2666).
export default deferredUntilFirstRoute(SearchScreen)
