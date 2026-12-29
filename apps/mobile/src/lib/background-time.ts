/** Only iOS pauses an app the moment it is left, and only there is time asked for. */
export async function withBackgroundTime(_name: string, work: () => Promise<unknown>) {
  await work()
}
