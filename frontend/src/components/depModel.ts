import { podHealth, type Connection, type Health, type PodSummary, type ScaledDown } from '../api'

/*
 * The app dependency model shared by the Map and 3D views: apps (companion <app>-…-agent workloads folded into
 * their app), the links between them, and what each app needs and what relies on it.
 */

export interface MApp {
  key: string
  ns: string
  name: string
  pods: PodSummary[]
  /** Companion workloads folded in (pgaas-agent, …). */
  helpers: string[]
  health: Health
  scaled: boolean
  /** Outside the selected namespaces: shown because an app inside connects to it, or it to one. */
  outside: boolean
}

export interface MEdge {
  from: string
  to: string
  /** Only a sidecar or companion workload holds the reference. */
  helper: boolean
  via: string[]
}

const SEVERITY: Record<Health, number> = { bad: 3, warn: 2, ok: 1, idle: 0 }
/** Namespace colours come from CSS (.nsc-0 … .nsc-7, one set per theme); this is how many there are. */
const NS_COLORS = 8
const keyOf = (ns: string, app: string) => `${ns}/${app}`

export type Model = ReturnType<typeof buildModel>
export type Reach = ReturnType<typeof reachability>

export function buildModel(allPods: PodSummary[], scaledDown: ScaledDown[], connections: Connection[], namespaces: string[]) {
  const scope = new Set(namespaces)
  const inScope = (ns: string) => scope.size === 0 || scope.has(ns)
  const fold = companions([...allPods.map((p) => (p.app ? keyOf(p.namespace, p.app) : '')), ...scaledDown.map((w) => keyOf(w.namespace, w.app))])
  const base = (k: string) => fold.get(k)?.base ?? k

  const every = new Map<string, MApp>()
  const touch = (k: string) => {
    let a = every.get(k)
    if (!a) {
      const ns = k.slice(0, k.indexOf('/'))
      a = { key: k, ns, name: k.slice(ns.length + 1), pods: [], helpers: [], health: 'idle', scaled: false, outside: !inScope(ns) }
      every.set(k, a)
    }
    return a
  }
  for (const p of allPods) {
    if (!p.app) continue
    const raw = keyOf(p.namespace, p.app)
    const a = touch(base(raw))
    a.pods.push(p)
    const c = fold.get(raw)
    if (c && !a.helpers.includes(c.name)) a.helpers.push(c.name)
  }
  for (const w of scaledDown) {
    const a = touch(base(keyOf(w.namespace, w.app)))
    if (!a.pods.length) a.scaled = true
  }
  for (const a of every.values()) {
    // Main pods first, so "open pod" opens the app and not its agent.
    a.pods.sort((x, y) => Number(fold.has(keyOf(x.namespace, x.app))) - Number(fold.has(keyOf(y.namespace, y.app))) || x.name.localeCompare(y.name))
    a.health = a.pods.map(podHealth).reduce<Health>((h, x) => (SEVERITY[x] > SEVERITY[h] ? x : h), 'idle')
    if (a.scaled) a.health = 'idle'
  }

  const merged = new Map<string, MEdge>()
  for (const c of connections) {
    const rawFrom = keyOf(c.fromNamespace, c.fromApp)
    const from = base(rawFrom)
    const to = base(keyOf(c.toNamespace, c.toApp))
    if (from === to) continue
    const helper = fold.has(rawFrom) || !c.direct
    const k = `${from}>${to}`
    const e = merged.get(k)
    if (e) {
      e.helper &&= helper
      e.via.push(...c.via.filter((v) => !e.via.includes(v)))
    } else merged.set(k, { from, to, helper, via: [...c.via] })
  }
  // Keep the links that touch the selected namespaces; their far ends come along as "outside" apps.
  const edges = [...merged.values()].filter((e) => inScope(every.get(e.from)?.ns ?? '') || inScope(every.get(e.to)?.ns ?? ''))
  const apps = new Map<string, MApp>()
  for (const e of edges) for (const k of [e.from, e.to]) apps.set(k, every.get(k) ?? touch(k))
  const lonely = new Map([...every].filter(([k, a]) => !apps.has(k) && !a.outside))

  const nsColor = new Map<string, string>()
  ;[...new Set([...every.values()].map((a) => a.ns))].sort().forEach((ns, i) => nsColor.set(ns, `nsc-${i % NS_COLORS}`))
  return { apps, edges, lonely, nsColor }
}

/** <base>-…-agent workloads that belong to another app in the same namespace (the longest base wins). */
function companions(keys: string[]): Map<string, { base: string; name: string }> {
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

/** Per app: what it needs (down), what relies on it (up), both transitive; and the unhealthy apps it leans on. */
export function reachability(apps: Map<string, MApp>, edges: MEdge[]) {
  const out = new Map<string, string[]>()
  const inc = new Map<string, string[]>()
  for (const k of apps.keys()) {
    out.set(k, [])
    inc.set(k, [])
  }
  for (const e of edges) {
    out.get(e.from)!.push(e.to)
    inc.get(e.to)!.push(e.from)
  }
  const closure = (start: string, adj: Map<string, string[]>) => {
    const seen = new Set<string>()
    const stack = [...adj.get(start)!]
    while (stack.length) {
      const k = stack.pop()!
      if (k === start || seen.has(k)) continue
      seen.add(k)
      stack.push(...adj.get(k)!)
    }
    return seen
  }
  const down = new Map<string, Set<string>>()
  const up = new Map<string, Set<string>>()
  const risk = new Map<string, string[]>()
  for (const k of apps.keys()) {
    down.set(k, closure(k, out))
    up.set(k, closure(k, inc))
  }
  for (const [k, needs] of down) {
    const sick = [...needs].filter((n) => apps.get(n)!.health === 'bad' || apps.get(n)!.health === 'warn' || apps.get(n)!.scaled)
    if (sick.length) risk.set(k, sick)
  }
  return { down, up, risk }
}
