import { NativeTabs } from 'expo-router/unstable-native-tabs'
import { NewTaskBar } from '../components/NewTaskBar'
import { liquidGlass } from '../theme/glass'
import { color } from '../theme/theme'

/**
 * THE TABS: Work is home, Tasks is every task by stage, Projects, Usage, and the system's search
 * tab. Settings opens from the gear in each tab's header. On iOS 26 New task is a bar above the
 * tabs; before that it is a header button.
 *
 * iOS draws the bar, so content runs under the glass and a tap on the current tab scrolls to the
 * top. SwiftUI Lists must stay on the first descendant chain for UIKit to find them.
 */
export function NativeTabsShell() {
  return (
    <NativeTabs tintColor={color.text} minimizeBehavior="onScrollDown">
      {liquidGlass ? (
        <NativeTabs.BottomAccessory>
          <NewTaskAccessory />
        </NativeTabs.BottomAccessory>
      ) : null}
      <NativeTabs.Trigger name="work" disableScrollToTop={false}>
        <NativeTabs.Trigger.Icon
          sf={{ default: 'rectangle.split.3x1', selected: 'rectangle.split.3x1.fill' }}
          md="table_rows"
        />
        <NativeTabs.Trigger.Label>Work</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="issues" disableScrollToTop={false}>
        <NativeTabs.Trigger.Icon
          sf={{ default: 'rectangle.3.group', selected: 'rectangle.3.group.fill' }}
          md="view_kanban"
        />
        <NativeTabs.Trigger.Label>Tasks</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="projects" disableScrollToTop={false}>
        <NativeTabs.Trigger.Icon sf={{ default: 'folder', selected: 'folder.fill' }} md="folder" />
        <NativeTabs.Trigger.Label>Projects</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="usage" disableScrollToTop={false}>
        <NativeTabs.Trigger.Icon
          sf={{ default: 'chart.bar', selected: 'chart.bar.fill' }}
          md="bar_chart"
        />
        <NativeTabs.Trigger.Label>Usage</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="search" role="search">
        <NativeTabs.Trigger.Icon sf="magnifyingglass" md="search" />
        <NativeTabs.Trigger.Label>Search</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}

function NewTaskAccessory() {
  return <NewTaskBar inline={NativeTabs.BottomAccessory.usePlacement() === 'inline'} />
}
