/** "Chrome on Linux" from a User-Agent header. */
export function browser(ua: string | null): string | null {
  if (!ua) return null
  const name = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /curl\//.test(ua) ? 'curl' : 'Browser'
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${name} on ${os}` : name
}

/** Loopback addresses read as "localhost". */
export function displayIp(ip: string | null): string | null {
  if (!ip) return null
  if (ip === '0:0:0:0:0:0:0:1' || ip === '::1' || ip === '127.0.0.1') return 'localhost'
  return ip
}

/** The versions a group of pods runs, most common first (several while a rollout is under way). */
export function versionsOf(pods: { version: string | null }[]): { version: string; count: number }[] {
  const m = new Map<string, number>()
  for (const p of pods) if (p.version) m.set(p.version, (m.get(p.version) ?? 0) + 1)
  return [...m.entries()].map(([version, count]) => ({ version, count })).sort((a, b) => b.count - a.count || a.version.localeCompare(b.version))
}
