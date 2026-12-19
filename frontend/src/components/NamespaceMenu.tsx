import { useEffect, useRef, useState } from 'react'
import { type Health, type NamespaceInfo } from '../api'

/*
 * Namespace picker: the name of what is shown, in the toolbar, opens a floating menu with All, the environments,
 * the groups and every namespace (health, pod count, paused). A namespace click adds it to the view or removes it;
 * a group or an environment shows exactly its namespaces (again: all). Esc or a click outside closes it.
 */

export interface NsStat {
  pods: number
  health: Health | null
}

interface Props {
  namespaces: NamespaceInfo[]
  stats: Map<string, NsStat>
  total: NsStat
  /** Selected namespaces; empty = all. */
  current: string[]
  onPick: (ns: string, additive?: boolean) => void
  /** Show exactly these namespaces (a group or an environment); picking the current set again shows all. */
  onPickSet: (names: string[]) => void
  /** Namespaces whose workloads were all paused (scaled to 0 by Pause). */
  paused: Set<string>
}

const SEVERITY: Record<Health, number> = { bad: 3, warn: 2, ok: 1, idle: 0 }
/** Environments in promotion order; others follow alphabetically. */
const ENV_ORDER = ['dev', 'qa', 'stage', 'prod']
const envRank = (e: string | null) => {
  const i = ENV_ORDER.indexOf(e ?? '')
  return i < 0 ? ENV_ORDER.length : i
}
/** Environment chips, only when there is a choice: with one environment a chip would just mean "all". */
function environments(namespaces: NamespaceInfo[]) {
  const envs = [...new Set(namespaces.map((n) => n.env).filter((e): e is string => !!e))].sort((a, b) => envRank(a) - envRank(b) || a.localeCompare(b))
  return envs.length > 1 ? envs : []
}
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))

/** The namespaces of one `group` label (null: no label), in environment order. */
function sections(list: NamespaceInfo[]) {
  const by = new Map<string | null, NamespaceInfo[]>()
  for (const n of list) by.set(n.group, [...(by.get(n.group) ?? []), n])
  return [...by.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)))
    .map(([group, items]) => ({
      group,
      items: [...items].sort((a, b) => envRank(a.env) - envRank(b.env) || (a.env ?? '').localeCompare(b.env ?? '') || a.name.localeCompare(b.name)),
    }))
}

/** Worst health of the current selection, for the dot on the button. */
function health(current: string[], stats: Map<string, NsStat>, total: NsStat) {
  if (!current.length) return total.health
  let h: Health | null = null
  for (const n of current) {
    const x = stats.get(n)?.health
    if (x && (!h || SEVERITY[x] > SEVERITY[h])) h = x
  }
  return h
}

export default function NamespaceMenu({ namespaces, stats, total, current, onPick, onPickSet, paused }: Props) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const label = current.length === 0 ? 'All namespaces' : current.length === 1 ? current[0] : `${current.length} namespaces`
  const q = filter.trim().toLowerCase()
  const list = namespaces.filter((n) => !q || [n.name, n.group ?? '', n.env ?? ''].some((s) => s.toLowerCase().includes(q)))
  // Namespaces labelled group=<g> (infra-dev, product-dev, ...) are shown under their group; without any, a flat list.
  const grouped = namespaces.some((n) => n.group)
  const envs = environments(namespaces)
  const item = (n: NamespaceInfo) => (
    <NsItem
      key={n.name}
      label={n.name}
      stat={stats.get(n.name) ?? { pods: 0, health: null }}
      active={current.includes(n.name)}
      onClick={() => onPick(n.name, true)}
      terminating={n.phase === 'Terminating'}
      paused={paused.has(n.name)}
      nested={grouped}
    />
  )

  return (
    <div className="ns-menu" ref={box}>
      <button
        className={`ns-menu-btn ${open ? 'open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={current.length > 1 ? `${current.join(', ')}\nClick to change` : 'Choose namespaces'}
      >
        <span className={`dot small ${health(current, stats, total) ?? 'none'}`} />
        <h1>{label}</h1>
        <svg className="ns-menu-caret" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M4 6l4 4 4-4" />
        </svg>
      </button>

      {open && (
        <div className="ns-pop" role="menu" aria-label="Namespaces">
          <div className="ns-pop-head">
            <input autoFocus className="ns-pop-filter" placeholder="Find namespace…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <span className="ns-num" title="Namespaces">{namespaces.length}</span>
          </div>
          {envs.length > 0 && (
            <div className="sb-envs" role="group" aria-label="Environment">
              {envs.map((e) => {
                const names = namespaces.filter((n) => n.env === e).map((n) => n.name)
                const on = sameSet(names, current)
                return (
                  <button
                    key={e}
                    className={`env-chip ${on ? 'active' : ''}`}
                    aria-pressed={on}
                    onClick={() => onPickSet(names)}
                    title={on ? 'Show all namespaces' : `Show the ${e} namespaces: ${names.join(', ')}`}
                  >
                    {e}
                  </button>
                )
              })}
            </div>
          )}
          <nav className="ns-pop-list">
            <NsItem label="All namespaces" stat={total} active={current.length === 0} onClick={() => onPick('')} all />
            {grouped
              ? sections(list).map((s) => {
                  const names = s.items.map((n) => n.name)
                  // Lit only when it adds something: a one-namespace group's namespace is lit already.
                  const on = sameSet(names, current) && names.length > 1
                  return (
                    <div key={s.group ?? ''} className="sb-group">
                      <button
                        className={`sb-group-head ${on ? 'active' : ''}`}
                        onClick={() => onPickSet(names)}
                        aria-pressed={on}
                        title={on ? 'Show all namespaces' : `Show only ${s.group ?? 'the namespaces without a group'}: ${names.join(', ')}`}
                      >
                        {s.group ?? 'other'}
                      </button>
                      {s.items.map(item)}
                    </div>
                  )
                })
              : list.map(item)}
            {list.length === 0 && q && <div className="sb-empty">No namespace matches.</div>}
          </nav>
        </div>
      )}
    </div>
  )
}

function NsItem({ label, stat, active, onClick, all, terminating, paused, nested }: {
  label: string
  stat: NsStat
  active: boolean
  onClick: () => void
  all?: boolean
  terminating?: boolean
  paused?: boolean
  /** Under a group heading: indented. */
  nested?: boolean
}) {
  return (
    <button
      className={`ns-item ${active ? 'active' : ''} ${stat.pods ? '' : 'empty-ns'} ${nested ? 'nested' : ''}`}
      onClick={onClick}
      title={all ? 'Show all namespaces' : active ? `Remove ${label} from the view` : `Add ${label} to the view`}
      aria-pressed={all ? undefined : active}
    >
      {all ? <span className="ns-glyph">◎</span> : <span className={`dot small ${stat.health ?? 'none'}`} />}
      <span className="ns-label">{label}</span>
      {terminating && <span className="tag">terminating</span>}
      {paused && <span className="tag paused" title="Paused: its apps are scaled to 0. Select it and click Resume.">paused</span>}
      <span className="ns-num">{stat.pods}</span>
    </button>
  )
}
