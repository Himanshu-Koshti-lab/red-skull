import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ABOUT } from './aboutContent'
import './about.css'

/**
 * About (button at the top right, or #about): what this app is and how another app connects to it, with a moving
 * diagram that plays the messages between them in order. Everything it shows comes from aboutContent.ts.
 */

export type Tone = 'accent' | 'ok' | 'warn' | 'violet' | 'sky' | 'muted'
export interface AboutNode { id: string; col: 0 | 1 | 2; row: 0 | 1 | 2; title: string; sub: string; tone: Tone }
export interface AboutStep {
  from: string
  to: string
  label: string
  detail?: string
  /** Parallel lane: -1 or 1 moves the link 12 px to one side (two messages between the same nodes). */
  lane?: -1 | 0 | 1
  /** For nodes in different rows and columns: vertical first ('vh', default), horizontal first ('hv'), or an S from
   *  a's top / bottom to b's bottom / top ('vv'). */
  route?: 'vh' | 'hv' | 'vv'
  /** Where the label goes, when the default (next to the middle of the link) collides. */
  at?: { x: number; y: number; anchor?: 'start' | 'middle' | 'end' }
}
export interface AboutCard { title: string; body: string; code?: string; note?: string }
export interface AboutStack { name: string; hint: string; code: string }
export interface AboutContent {
  app: string
  tagline: string
  intro: string
  diagramTitle: string
  nodes: AboutNode[]
  steps: AboutStep[]
  stepsTitle: string
  cards: AboutCard[]
  codeTitle: string
  stacks: AboutStack[]
  talks: [string, string, string, string][]
  foot: string
}

// ---- inline `code` in plain strings ----

function Text({ children }: { children: string }) {
  const parts = children.split('`')
  return <>{parts.map((p, i) => (i % 2 ? <code key={i}>{p}</code> : <span key={i}>{p}</span>))}</>
}

// ---- the moving diagram ----

const W = 1100
const H = 390
const BOX = { w: 210, h: 64 }
const X = [20, 445, 870]
const Y = [16, 160, 310]
const CYCLE_PER_STEP = 2 // seconds

type Pt = { x: number; y: number }
type Box = { x: number; y: number; cx: number; cy: number }

function box(n: AboutNode): Box {
  const x = X[n.col], y = Y[n.row]
  return { x, y, cx: x + BOX.w / 2, cy: y + BOX.h / 2 }
}

interface Laid { d: string; label: Pt; anchor: 'start' | 'middle' | 'end'; detailBelow: boolean }

/** The link between two boxes, and where its label goes. */
function layout(a: Box, b: Box, s: AboutStep): Laid {
  const off = (s.lane ?? 0) * 12
  if (a.y === b.y) {
    // same row: horizontal, between the facing sides
    const right = b.x > a.x
    const x1 = right ? a.x + BOX.w : a.x
    const x2 = right ? b.x : b.x + BOX.w
    const y = a.cy + off
    const above = (s.lane ?? 0) <= 0
    return { d: `M${x1},${y} L${x2},${y}`, label: { x: (x1 + x2) / 2, y: above ? y - 28 : y + 24 }, anchor: 'middle', detailBelow: true }
  }
  if (a.x === b.x) {
    // same column: vertical, between the facing sides
    const down = b.y > a.y
    const y1 = down ? a.y + BOX.h : a.y
    const y2 = down ? b.y : b.y + BOX.h
    const x = a.cx + off
    const mid = (y1 + y2) / 2
    if (a.x === X[2]) {
      // right column: no room on the right, so both lanes' labels go on the left, one above the other
      const lane = s.lane ?? 0
      return { d: `M${x},${y1} L${x},${y2}`, label: { x: a.cx - 22, y: lane < 0 ? mid - 20 : lane > 0 ? mid + 14 : mid - 2 }, anchor: 'end', detailBelow: true }
    }
    const left = (s.lane ?? 0) < 0
    return { d: `M${x},${y1} L${x},${y2}`, label: { x: left ? x - 10 : x + 10, y: mid - 2 }, anchor: left ? 'end' : 'start', detailBelow: true }
  }
  const right = b.x > a.x
  const down = b.y > a.y
  if (s.route === 'vv') {
    const p1 = { x: a.cx + off, y: down ? a.y + BOX.h : a.y }
    const p2 = { x: b.cx + off, y: down ? b.y : b.y + BOX.h }
    const my = (p1.y + p2.y) / 2
    return { d: `M${p1.x},${p1.y} C${p1.x},${my} ${p2.x},${my} ${p2.x},${p2.y}`, label: { x: (p1.x + p2.x) / 2, y: my - 18 }, anchor: 'middle', detailBelow: true }
  }
  if ((s.route ?? 'vh') === 'vh') {
    // leave a from its top / bottom, arrive at b's facing side
    const p1 = { x: a.cx + off, y: down ? a.y + BOX.h : a.y }
    const p2 = { x: right ? b.x : b.x + BOX.w, y: b.cy + off }
    return {
      d: `M${p1.x},${p1.y} C${p1.x},${p2.y} ${p1.x},${p2.y} ${p2.x},${p2.y}`,
      label: { x: (p1.x + p2.x) / 2 + (right ? 40 : -40), y: p2.y + (down ? -30 : -30) }, anchor: 'middle', detailBelow: true,
    }
  }
  // leave a from its facing side, arrive at b's top / bottom
  const p1 = { x: right ? a.x + BOX.w : a.x, y: a.cy + off }
  const p2 = { x: b.cx + off, y: down ? b.y : b.y + BOX.h }
  return {
    d: `M${p1.x},${p1.y} C${p2.x},${p1.y} ${p2.x},${p1.y} ${p2.x},${p2.y}`,
    label: { x: (p1.x + p2.x) / 2 - (right ? 40 : -40), y: p1.y - 30 }, anchor: 'middle', detailBelow: true,
  }
}

const toneVar = (t: Tone) =>
  t === 'accent' ? 'var(--ab-accent)' : t === 'ok' ? 'var(--ab-ok)' : t === 'warn' ? 'var(--ab-warn)'
    : t === 'violet' ? 'var(--ab-violet)' : t === 'sky' ? 'var(--ab-sky)' : 'var(--ab-muted)'

export function FlowDiagram({ content }: { content: AboutContent }) {
  const byId = new Map(content.nodes.map((n) => [n.id, n]))
  const n = content.steps.length
  const cycle = n * CYCLE_PER_STEP
  return (
    <svg className="ab-flow" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={content.steps.map((s, i) => `${i + 1}: ${byId.get(s.from)?.title} → ${byId.get(s.to)?.title}, ${s.label}`).join('; ')}>
      <defs>
        <marker id="ab-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" className="ab-arrowhead" />
        </marker>
      </defs>
      {content.steps.map((s, i) => {
        const a = byId.get(s.from), b = byId.get(s.to)
        if (!a || !b) return null
        const l = layout(box(a), box(b), s)
        const pos = s.at ?? { ...l.label, anchor: l.anchor }
        const start = (i / n).toFixed(4)
        const end = ((i + 0.8) / n).toFixed(4)
        const keyTimes = `0;${start};${end};1`
        return (
          <g key={i}>
            <path id={`ab-step-${i}`} d={l.d} className="ab-link" markerEnd="url(#ab-arrow)" />
            <circle r="6" className="ab-dot" opacity="0">
              <animateMotion dur={`${cycle}s`} repeatCount="indefinite" calcMode="linear" keyPoints="0;0;1;1" keyTimes={keyTimes}>
                <mpath href={`#ab-step-${i}`} />
              </animateMotion>
              <animate attributeName="opacity" dur={`${cycle}s`} repeatCount="indefinite" calcMode="discrete" values="0;1;0;0" keyTimes={keyTimes} />
            </circle>
            <text x={pos.x} y={pos.y} textAnchor={pos.anchor ?? 'middle'} className="ab-step">
              <tspan className="ab-step-n">{i + 1}</tspan> {s.label}
              <animate attributeName="opacity" dur={`${cycle}s`} repeatCount="indefinite" calcMode="discrete" values="0.55;1;0.55;0.55" keyTimes={keyTimes} />
            </text>
            {s.detail && <text x={pos.x} y={pos.y + 14} textAnchor={pos.anchor ?? 'middle'} className="ab-step-detail">{s.detail}</text>}
          </g>
        )
      })}
      {content.nodes.map((node) => {
        const b = box(node)
        return (
          <g key={node.id}>
            <rect x={b.x} y={b.y} width={BOX.w} height={BOX.h} rx="10" className="ab-node" style={{ stroke: toneVar(node.tone) }} />
            <text x={b.cx} y={b.y + 27} textAnchor="middle" className="ab-node-title" style={{ fill: toneVar(node.tone) }}>{node.title}</text>
            <text x={b.cx} y={b.y + 46} textAnchor="middle" className="ab-node-sub">{node.sub}</text>
          </g>
        )
      })}
    </svg>
  )
}

// ---- the page ----

function Code({ children }: { children: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard?.writeText(children).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200) })
  }
  return (
    <div className="ab-code">
      <button type="button" className="ab-copy" onClick={copy} title="Copy">{copied ? 'copied' : 'copy'}</button>
      <pre>{children}</pre>
    </div>
  )
}

function Card({ n, title, children }: { n?: number; title: string; children: ReactNode }) {
  return (
    <section className="ab-card">
      <div className="ab-card-head">
        {n !== undefined && <span className="ab-n">{n}</span>}
        <span className="ab-card-title">{title}</span>
      </div>
      <div className="ab-card-body">{children}</div>
    </section>
  )
}

export function AboutPage({ content = ABOUT }: { content?: AboutContent }) {
  const [stack, setStack] = useState(0)
  const st = content.stacks[stack]
  return (
    <div className="ab-page">
      <section className="ab-hero">
        <h2>{content.app} — {content.tagline}</h2>
        <p><Text>{content.intro}</Text></p>
      </section>

      <section className="ab-card">
        <div className="ab-card-head">
          <span className="ab-card-title">{content.diagramTitle}</span>
          <span className="ab-note">the {content.steps.length} messages, in order</span>
        </div>
        <div className="ab-flow-wrap"><FlowDiagram content={content} /></div>
      </section>

      <h3 className="ab-h">{content.stepsTitle}</h3>
      <div className="ab-steps">
        {content.cards.map((c, i) => (
          <Card key={c.title} n={i + 1} title={c.title}>
            <p><Text>{c.body}</Text></p>
            {c.code && <Code>{c.code}</Code>}
            {c.note && <p className="ab-muted"><Text>{c.note}</Text></p>}
          </Card>
        ))}
      </div>

      {st && (
        <section className="ab-card">
          <div className="ab-card-head">
            <span className="ab-card-title">{content.codeTitle}</span>
            <span className="ab-spacer" />
            <div className="ab-tabs" role="tablist" aria-label="Examples">
              {content.stacks.map((s, i) => (
                <button type="button" key={s.name} role="tab" aria-selected={i === stack} className={i === stack ? 'active' : ''} onClick={() => setStack(i)}>
                  {s.name}
                </button>
              ))}
            </div>
          </div>
          <div className="ab-card-body">
            <p><Text>{st.hint}</Text></p>
            <Code>{st.code}</Code>
          </div>
        </section>
      )}

      <section className="ab-card">
        <div className="ab-card-head"><span className="ab-card-title">Who talks to whom</span></div>
        <div className="ab-table-wrap">
          <table className="ab-table">
            <thead><tr><th>from → to</th><th>what</th><th>when</th><th>secured by</th></tr></thead>
            <tbody>
              {content.talks.map(([who, what, when, how]) => (
                <tr key={who + what}><td><b>{who}</b></td><td><Text>{what}</Text></td><td className="ab-muted"><Text>{when}</Text></td><td><Text>{how}</Text></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="ab-muted ab-foot"><Text>{content.foot}</Text></p>
    </div>
  )
}

const isAboutHash = () => window.location.hash === '#about'

/**
 * The ⓘ About button for the top bar. It opens the About page over the app (Esc or ✕ closes it); #about in the URL
 * opens it directly, so the page can be linked.
 */
export default function AboutButton({ content = ABOUT }: { content?: AboutContent }) {
  const [open, setOpen] = useState(isAboutHash)
  useEffect(() => {
    const onHash = () => setOpen(isAboutHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const show = () => {
    if (!isAboutHash()) window.history.pushState(null, '', `${window.location.pathname}${window.location.search}#about`)
    setOpen(true)
  }
  const close = () => {
    if (isAboutHash()) window.history.pushState(null, '', `${window.location.pathname}${window.location.search}`)
    setOpen(false)
  }
  return (
    <>
      <button type="button" className={`ab-btn${open ? ' active' : ''}`} onClick={() => (open ? close() : show())}
        aria-pressed={open} title={`About ${content.app}: how to connect your app`}>ⓘ About</button>
      {open && createPortal(<AboutOverlay content={content} onClose={close} />, document.body)}
    </>
  )
}

export function AboutOverlay({ content = ABOUT, onClose }: { content?: AboutContent; onClose: () => void }) {
  return (
    <div className="ab-overlay" role="dialog" aria-modal="true" aria-label={`About ${content.app}`}>
      <header className="ab-bar">
        <button type="button" className="ab-back" onClick={onClose} title="Back (Esc)">← {content.app}</button>
        <span className="ab-sep">/</span>
        <h1>About</h1>
        <span className="ab-note">How to connect your app to {content.app}</span>
        <span className="ab-spacer" />
        <button type="button" className="ab-close" onClick={onClose} aria-label="Close About">✕</button>
      </header>
      <div className="ab-scroll"><AboutPage content={content} /></div>
    </div>
  )
}
