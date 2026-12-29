/**
 * WHERE THE PERSON IS, KEPT WHILE THE APP CONNECTS.
 *
 * With a slow server the app opens on saved data. When the server answers, the whole data layer is
 * replaced by the connected one, and every screen with it. This remembers the screens that were
 * open and puts them back, so nobody is sent to Work in the middle of something.
 *
 * Only for that one change: the same member on the same server, from saved to connected.
 */

interface SavedRoute {
  readonly name: string
  readonly params?: object
  readonly state?: SavedPlace
}
export interface SavedPlace {
  readonly index?: number
  readonly routes: readonly SavedRoute[]
}

/** The slice of the navigation container this uses. */
export interface PlaceNavigation {
  isReady(): boolean
  getRootState(): unknown
  resetRoot(state: never): void
  addListener(type: 'state', handler: () => void): () => void
}

/** Names and parameters only: the keys belong to the navigators that are about to go. */
export function placeOf(state: unknown): SavedPlace | null {
  const { routes, index } = (state ?? {}) as { routes?: unknown; index?: unknown }
  if (!Array.isArray(routes) || routes.length === 0) return null
  return {
    ...(typeof index === 'number' ? { index } : {}),
    routes: routes.map((route: { name: string; params?: object; state?: unknown }) => {
      const inner = placeOf(route.state)
      return {
        name: route.name,
        ...(route.params ? { params: route.params } : {}),
        ...(inner ? { state: inner } : {}),
      }
    }),
  }
}

export function createPlaceKeeper() {
  let kept: { owner: string; place: SavedPlace } | null = null
  return {
    /** Call when a set of screens has mounted. Returns what to do when it goes. */
    mounted(navigation: PlaceNavigation, owner: string, connected: boolean): () => void {
      const back = connected && kept?.owner === owner ? kept.place : null
      kept = null
      if (!connected) {
        const remember = () => {
          const place = navigation.isReady() ? placeOf(navigation.getRootState()) : null
          if (place) kept = { owner, place }
        }
        remember()
        return navigation.addListener('state', remember)
      }
      if (!back) return () => {}
      if (navigation.isReady()) {
        navigation.resetRoot(back as never)
        return () => {}
      }
      const stop = navigation.addListener('state', () => {
        if (!navigation.isReady()) return
        stop()
        navigation.resetRoot(back as never)
      })
      return stop
    },
  }
}
