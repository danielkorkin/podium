/**
 * Whether this build shows screens made for the people building the app: the gallery, and entry
 * rows to screens that are not finished. True in development, and in a release build made with
 * `EXPO_PUBLIC_DEVELOPMENT_SCREENS=1` (the simulator kit, for screenshots). Never in the App Store.
 */
export const developmentScreens: boolean =
  process.env.NODE_ENV === 'development' || process.env.EXPO_PUBLIC_DEVELOPMENT_SCREENS === '1'
