import { Redirect } from 'expo-router'
import { developmentScreens } from '../../src/lib/development-screens'
import { GalleryScreen } from '../../src/screens/GalleryScreen'

/** Development builds only; anywhere else the address leads to Settings. */
export default function GalleryRoute() {
  return developmentScreens ? <GalleryScreen /> : <Redirect href="/settings" />
}
