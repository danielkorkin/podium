import { Tabs } from 'expo-router'
import type { ComponentProps } from 'react'
import { TabBar } from '../../src/components/TabBar'
import { MOBILE_TABS } from '../../src/lib/navigation'
import { noticeScreenLayout } from '../../src/navigation/notice-screen-layout'

export const unstable_settings = { initialRouteName: 'work' }

/** The web build keeps its own floating tab bar, with the same tabs. */
export default function TabsLayout() {
  return (
    <Tabs
      tabBar={(props) => <TabBar {...(props as unknown as ComponentProps<typeof TabBar>)} />}
      screenOptions={{ headerShown: false, freezeOnBlur: true }}
      screenLayout={noticeScreenLayout}
    >
      {MOBILE_TABS.map(({ name, title }) => (
        <Tabs.Screen key={name} name={name} options={{ title }} />
      ))}
    </Tabs>
  )
}
