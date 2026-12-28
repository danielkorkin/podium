import base from './vite.command-status.config'

/** The card of a used-up plan (POD-52): the command-status page's fonts and stubs, its own entry. */
export default async () => {
  const config = await base()
  return {
    ...config,
    optimizeDeps: { ...config.optimizeDeps, entries: ['limit-offer-harness.html'] },
    server: { ...config.server, port: 8095 },
  }
}
