import { requireOptionalNativeModule } from 'expo-modules-core'

const native = requireOptionalNativeModule<{
  begin(name: string): number
  end(task: number): void
}>('PodiumBackgroundTime')

/** Keeps the app running, for as long as iOS allows, until `work` is done. */
export async function withBackgroundTime(name: string, work: () => Promise<unknown>) {
  const task = native?.begin(name)
  try {
    await work()
  } finally {
    if (task !== undefined) native?.end(task)
  }
}
