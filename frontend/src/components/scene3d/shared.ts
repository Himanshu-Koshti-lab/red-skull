import * as THREE from 'three'
import type { Health } from '../../api'
import type { MApp, MEdge, Model, Reach } from '../depModel'

/*
 * What the 3D views (galaxy, city) share: colours, the shape of a built world, and the links with their packets.
 * A builder (galaxy.ts, city.ts) turns the dependency model into a World; the engine (engine.ts) runs any World:
 * camera, bloom, picking, blast radius, labels, links and packets, shockwaves.
 */

export type Mode = 'galaxy' | 'city'

export const HEALTH_HEX: Record<Health, number> = { ok: 0x34d399, warn: 0xfbbf24, bad: 0xfb7185, idle: 0x94a3b8 }
/** The Map view's namespace colours (.nsc-0 … .nsc-7, dark theme): the 3D views are always at night. */
export const NS_HEX = [0xa78bfa, 0x22d3ee, 0xf472b6, 0xfbbf24, 0x34d399, 0x60a5fa, 0xfb923c, 0xe879f9]
export const EDGE_HEX = 0xf472b6
export const NEEDS_HEX = 0x22d3ee
export const IMPACT_HEX = 0xfb7185
export const SEG = 40

export const nsHex = (model: Model, ns: string) => NS_HEX[Number(model.nsColor.get(ns)?.slice(4) ?? 0) % NS_HEX.length]
export const cssHex = (n: number) => `#${n.toString(16).padStart(6, '0')}`

/** A stable number in [0, 1) per string: layouts and phases stay put across refreshes. */
export function rand(s: string) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 100003) / 100003
}

/** One app in the scene: a planet or a building. */
export interface Unit {
  key: string
  app: MApp
  /** Moved by the builder's tick (planets) or fixed (buildings); links leave from pivot + top. */
  pivot: THREE.Object3D
  top: number
  labelY: number
  size: number
  phase: number
  /** Its main material: the engine raises the glow on focus and flickers it when the app is at risk. */
  body: THREE.MeshStandardMaterial
  emissive: number
  glow: THREE.Sprite | null
  shock: THREE.Mesh | null
  /** Shockwaves on the ground (city) or facing the camera (galaxy). */
  shockFlat: boolean
  /** Materials and their full opacity, faded with the app (dimmed by focus or the filter). */
  fadeMats: { m: THREE.Material; base: number }[]
  /** Small parts hidden when the app is dimmed (moons, roof lights). */
  hide: THREE.Object3D[]
  label: HTMLDivElement
  fade: number
  focusDist: number
}

/** A namespace: a star or a district. Clicking it flies there. */
export interface Landmark {
  ns: string
  center: THREE.Vector3
  extent: number
  labelY: number
  label: HTMLDivElement
}

export interface EdgeObj {
  e: MEdge
  from: Unit
  to: Unit
  mat: THREE.LineBasicMaterial
  pts: Float32Array
  geo: THREE.BufferGeometry
  /** Packets on this link: their offsets along it. */
  packets: number[]
}

export interface World {
  reach: Reach
  group: THREE.Group
  /** Where the camera rests, and what it looks at. */
  home: THREE.Vector3
  lookAt: THREE.Vector3
  maxPolar: number
  fog: number
  units: Map<string, Unit>
  landmarks: Landmark[]
  edges: EdgeObj[]
  /** How high a link arcs: a share of its length, plus a minimum. */
  lift: [number, number]
  packets: THREE.Points
  packetPos: Float32Array
  packetCol: Float32Array
  pickables: THREE.Object3D[]
  tick: (dt: number, sim: number, real: number) => void
  dispose: () => void
}

export function glowTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.2, 'rgba(255,255,255,.55)')
  grad.addColorStop(0.5, 'rgba(255,255,255,.12)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 128, 128)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** Labels are DOM, placed over the canvas each frame; `labels` collects them to remove with the world. */
export function label(host: HTMLElement, labels: HTMLElement[], cls: string, html: string) {
  const d = document.createElement('div')
  d.className = cls
  d.innerHTML = html
  host.appendChild(d)
  labels.push(d)
  return d
}

export const appLabel = (a: MApp, extra = '') =>
  `<i class="dot small ${a.health}"></i>${esc(a.name)}${a.scaled ? '<small>scaled to 0</small>' : extra}`

/** A ring for shockwaves: failing and degraded apps only. */
export function shockRing(geo: THREE.RingGeometry, a: MApp) {
  if (a.health !== 'bad' && a.health !== 'warn') return null
  return new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ color: HEALTH_HEX[a.health], transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
  )
}

/** The links between units, as lines rebuilt each frame, and one Points cloud for every packet. */
export function buildLinks(group: THREE.Group, model: Model, units: Map<string, Unit>, glow: THREE.Texture, packetSize: number) {
  const edges: EdgeObj[] = []
  for (const e of model.edges) {
    const from = units.get(e.from)
    const to = units.get(e.to)
    if (!from || !to) continue
    const pts = new Float32Array((SEG + 1) * 3)
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pts, 3))
    const mat = new THREE.LineBasicMaterial({ color: EDGE_HEX, transparent: true, opacity: e.helper ? 0.12 : 0.32, blending: THREE.AdditiveBlending, depthWrite: false })
    const line = new THREE.Line(geo, mat)
    line.frustumCulled = false
    group.add(line)
    const n = e.helper ? 1 : 3
    edges.push({ e, from, to, mat, pts, geo, packets: Array.from({ length: n }, (_, i) => i / n + rand(`${e.from}>${e.to}`) / n) })
  }
  const count = edges.reduce((n, x) => n + x.packets.length, 0)
  const packetPos = new Float32Array(Math.max(1, count) * 3)
  const packetCol = new Float32Array(Math.max(1, count) * 3)
  const pGeo = new THREE.BufferGeometry()
  pGeo.setAttribute('position', new THREE.BufferAttribute(packetPos, 3))
  pGeo.setAttribute('color', new THREE.BufferAttribute(packetCol, 3))
  pGeo.setDrawRange(0, count)
  const packets = new THREE.Points(
    pGeo,
    new THREE.PointsMaterial({ size: packetSize, map: glow, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
  )
  packets.frustumCulled = false
  group.add(packets)
  return { edges, packets, packetPos, packetCol }
}

/** Frees the GPU side of a world and removes its labels. */
export function disposer(group: THREE.Group, labels: HTMLElement[], extra: { dispose: () => void }[] = []) {
  return () => {
    const seen = new Set<object>()
    group.traverse((o) => {
      const m = o as THREE.Mesh
      if (m.geometry && !seen.has(m.geometry)) {
        seen.add(m.geometry)
        m.geometry.dispose()
      }
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : []
      for (const x of mats) {
        if (seen.has(x)) continue
        seen.add(x)
        const map = (x as THREE.MeshStandardMaterial).emissiveMap
        if (map && !seen.has(map)) {
          seen.add(map)
          map.dispose()
        }
        x.dispose()
      }
    })
    for (const x of extra) x.dispose()
    for (const d of labels) d.remove()
  }
}
