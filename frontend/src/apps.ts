/*
 * Which app a workload belongs to. A companion workload named <app>-…-agent (pgaas-agent sidecar apps such as
 * hawkeye-pgaas-agent) belongs to <app> in the same namespace: the List shows its pods under that app and the Map
 * folds it into that app's node.
 */

const keyOf = (ns: string, app: string) => `${ns}/${app}`

/** <base>-…-agent workloads that belong to another app in the same namespace (the longest base wins). */
export function companions(keys: string[]): Map<string, { base: string; name: string }> {
  const all = new Set(keys.filter(Boolean))
  const out = new Map<string, { base: string; name: string }>()
  for (const k of all) {
    const ns = k.slice(0, k.indexOf('/'))
    const app = k.slice(ns.length + 1)
    if (!app.endsWith('-agent')) continue
    let best = ''
    for (const other of all) {
      if (other === k || !other.startsWith(`${ns}/`)) continue
      const b = other.slice(ns.length + 1)
      if (app.startsWith(`${b}-`) && b.length > best.length && !b.endsWith('-agent')) best = b
    }
    if (best) out.set(k, { base: keyOf(ns, best), name: app.slice(best.length + 1) })
  }
  return out
}
