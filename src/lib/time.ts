/**
 * Compact "X ago" formatter used in card-y / list-y UIs where
 * a full-precision timestamp would be visual clutter.
 *
 * Returns:
 *   < 60s         → "just now"
 *   < 60m         → "{n}m"   (e.g. "5m")
 *   < 24h         → "{n}h"
 *   < 30d         → "{n}d"
 *   else          → toLocaleDateString() (e.g. "5/2/2026")
 *
 * Tolerant of clock skew: future timestamps render as "just now"
 * rather than negative values.
 */
export function formatRelTime(iso: string): string {
  const date = new Date(iso)
  const diffMs = Date.now() - date.getTime()
  if (diffMs < 0) return 'just now'
  const minutes = Math.floor(diffMs / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d`
  return date.toLocaleDateString()
}
