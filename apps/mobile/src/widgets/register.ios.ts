import { afterFirstRoute } from '../client/first-route'

/**
 * Creating a widget or Live Activity writes its layout into the app group, where the extension
 * reads it; until the app has done that once, the extension has nothing to draw. It waits for the
 * first screen, because nothing there needs it and loading @expo/ui would delay it.
 */
void afterFirstRoute().then(() => {
  try {
    const { workWidget } = require('./WorkWidget') as typeof import('./WorkWidget')
    require('./AllWork')
    // iOS leaves a placed widget blank until it has an entry to show, even one without data.
    // This also redraws widgets placed before this version's layout was written.
    workWidget.updateSnapshot({})
  } catch (error) {
    // A build without the extension still has to run.
    console.warn('Widgets are not available in this build.', error)
  }
})
