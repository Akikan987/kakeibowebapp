/** How long to wait before syncing again by itself; null when everything is up to date. */
export function syncRetryDelay(hasUnsentChanges: boolean, lastSyncFailed: boolean): number | null {
  if (hasUnsentChanges) return 60 * 1000
  return lastSyncFailed ? 5 * 60 * 1000 : null
}
