import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { podHealth, type Connection, type Health, type PodSummary, type ScaledDown } from '../api'
import { buildModel, reachability, type MApp, type MEdge, type Model, type Reach } from './depModel'

/*
 * 3D view: the cluster as a galaxy. Every namespace is a star; its apps are planets on tilted orbits around it, sized
 * by pod count and coloured by health; every pod is a moon. A ring round a planet means its pods restarted. Config
 * dependencies (the Map view's links) are arcs between planets with packets flowing from caller to callee: rose
 * packets head for a failing app, and packets bound for an app scaled to 0 vanish before they arrive. Failing apps
 * send out shockwaves, and apps that lean on them flicker. Click a planet to follow it and see its blast radius,
 * double-click to open its pod, click a star to fly to its namespace, or let the tour fly from app to app.
 */

interface Props {
  allPods: PodSummary[]
  scaledDown: ScaledDown[]
  connections: Connection[] | null
  namespaces: string[]
  search: string
  loading: boolean
  error: string | null
  onSelect: (p: PodSummary) => void
  onClosePod: () => void
  compact: boolean
}

type Role = '' | 'sel' | 'needs' | 'impacted' | 'dim'

const HEALTH_HEX: Record<Health, number> = { ok: 0x34d399, warn: 0xfbbf24, bad: 0xfb7185, idle: 0x94a3b8 }
const HEALTH_LABEL: Record<Health, string> = { ok: 'Healthy', warn: 'Degraded', bad: 'Failing', idle: 'No pods' }
const SEVERITY: Record<Health, number> = { bad: 3, warn: 2, ok: 1, idle: 0 }
/** The Map view's namespace colours (.nsc-0 … .nsc-7, dark theme): the 3D view is always in space. */
const NS_HEX = [0xa78bfa, 0x22d3ee, 0xf472b6, 0xfbbf24, 0x34d399, 0x60a5fa, 0xfb923c, 0xe879f9]
const EDGE_HEX = 0xf472b6
const NEEDS_HEX = 0x22d3ee
const IMPACT_HEX = 0xfb7185
const SEG = 40
const MAX_LIGHTS = 10
const MAX_MOONS = 24

/** A stable number in [0, 1) per string: orbits keep their phase and tilt across refreshes. */
function rand(s: string) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 100003) / 100003
}

/* ---------------------------------------------------------------- layout (no three.js objects) */

interface GSystem {
  ns: string
  color: number
  center: THREE.Vector3
  sunR: number
  extent: number
  pods: number
  outside: boolean
  planets: GPlanet[]
}

interface GPlanet {
  app: MApp
  sys: GSystem
  orbitR: number
  speed: number
  phase: number
  tilt: number
  node: number
  radius: number
  restarts: number
}

function layoutGalaxy(apps: MApp[], nsColor: Map<string, string>): { systems: GSystem[]; radius: number } {
  const byNs = new Map<string, MApp[]>()
  for (const a of apps) byNs.set(a.ns, [...(byNs.get(a.ns) ?? []), a])
  const systems: GSystem[] = [...byNs.keys()].sort().map((ns) => {
    const list = byNs.get(ns)!.sort((x, y) => x.name.localeCompare(y.name))
    const pods = list.reduce((n, a) => n + a.pods.length, 0)
    const sunR = Math.min(6, 2.2 + Math.sqrt(pods) * 0.45)
    const idx = Number(nsColor.get(ns)?.slice(4) ?? 0)
    const sys: GSystem = { ns, color: NS_HEX[idx % NS_HEX.length], center: new THREE.Vector3(), sunR, extent: 0, pods, outside: list.every((a) => a.outside), planets: [] }
    let r = sunR + 5
    for (const a of list) {
      const radius = a.scaled ? 0.9 : Math.min(3, 0.9 + Math.sqrt(a.pods.length) * 0.45)
      r += radius + 2.2
      const seed = rand(a.key)
      sys.planets.push({
        app: a,
        sys,
        orbitR: r,
        speed: (1.4 / Math.sqrt(r)) * (0.85 + seed * 0.3),
        phase: seed * Math.PI * 2,
        tilt: (rand(`${a.key}#t`) - 0.5) * 0.5,
        node: rand(`${a.key}#n`) * Math.PI * 2,
        radius,
        restarts: a.pods.reduce((n, p) => n + p.restarts, 0),
      })
      r += radius + 0.8
    }
    sys.extent = r + 3
    return sys
  })

  // Stars on a ring, each with room for its outermost orbit, bobbing up and down a little for depth.
  if (systems.length === 1) return { systems, radius: systems[0].extent }
  const circ = systems.reduce((n, s) => n + s.extent * 2 + 14, 0)
  const R = Math.max(circ / (2 * Math.PI), systems.length > 1 ? systems[0].extent + systems[1].extent : 0)
  let walked = 0
  let radius = 0
  for (const [i, s] of systems.entries()) {
    walked += s.extent + 7
    const ang = (walked / circ) * Math.PI * 2
    walked += s.extent + 7
    s.center.set(Math.cos(ang) * R, Math.sin(i * 1.7) * 7, Math.sin(ang) * R)
    radius = Math.max(radius, s.center.length() + s.extent)
  }
  return { systems, radius }
}

function planetPos(p: GPlanet, t: number, out: THREE.Vector3) {
  const a = p.phase + t * p.speed
  const x = Math.cos(a) * p.orbitR
  const z = Math.sin(a) * p.orbitR
  const y = z * Math.sin(p.tilt)
  const z2 = z * Math.cos(p.tilt)
  const cn = Math.cos(p.node)
  const sn = Math.sin(p.node)
  return out.set(p.sys.center.x + x * cn - z2 * sn, p.sys.center.y + y, p.sys.center.z + x * sn + z2 * cn)
}

/* ---------------------------------------------------------------- the world: three.js objects for one model */

interface Moon {
  mesh: THREE.Mesh
  r: number
  speed: number
  phase: number
  tilt: number
}

interface PlanetObj {
  g: GPlanet
  pivot: THREE.Group
  body: THREE.Mesh
  mat: THREE.MeshStandardMaterial
  glow: THREE.Sprite
  shock: THREE.Mesh | null
  ring: THREE.Mesh | null
  moons: Moon[]
  label: HTMLDivElement
  fade: number
}

interface EdgeObj {
  e: MEdge
  from: PlanetObj
  to: PlanetObj
  mat: THREE.LineBasicMaterial
  pts: Float32Array
  geo: THREE.BufferGeometry
  /** Packets per link and their offsets along it. */
  packets: number[]
}

interface SunObj {
  sys: GSystem
  body: THREE.Mesh
  corona: THREE.Sprite
  label: HTMLDivElement
}

interface World {
  model: Model
  reach: Reach
  group: THREE.Group
  radius: number
  planets: Map<string, PlanetObj>
  suns: SunObj[]
  edges: EdgeObj[]
  packets: THREE.Points
  packetPos: Float32Array
  packetCol: Float32Array
  pickables: THREE.Object3D[]
  dispose: () => void
}

function glowTexture() {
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

function el(cls: string, html: string) {
  const d = document.createElement('div')
  d.className = cls
  d.innerHTML = html
  return d
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

function buildWorld(model: Model, reach: Reach, labels: HTMLElement, glow: THREE.Texture): World {
  const group = new THREE.Group()
  const all = [...model.apps.values(), ...model.lonely.values()]
  const { systems, radius } = layoutGalaxy(all, model.nsColor)
  const planets = new Map<string, PlanetObj>()
  const suns: SunObj[] = []
  const pickables: THREE.Object3D[] = []
  const domLabels: HTMLElement[] = []

  const sphere = new THREE.SphereGeometry(1, 40, 24)
  const moonGeo = new THREE.SphereGeometry(0.26, 12, 8)
  const shockGeo = new THREE.RingGeometry(0.94, 1, 72)
  const moonMats = Object.fromEntries(
    (Object.keys(HEALTH_HEX) as Health[]).map((h) => [h, new THREE.MeshStandardMaterial({ color: HEALTH_HEX[h], emissive: HEALTH_HEX[h], emissiveIntensity: 0.5, roughness: 0.5 })]),
  ) as Record<Health, THREE.MeshStandardMaterial>

  // A floor grid under the galaxy, for a sense of depth when the camera tilts.
  const grid = new THREE.PolarGridHelper(radius * 1.25, 16, 10, 96, 0x6d5dfc, 0x2a2a55)
  const gridMat = grid.material as THREE.Material
  gridMat.transparent = true
  gridMat.opacity = 0.16
  grid.position.y = -14
  group.add(grid)

  for (const [i, sys] of systems.entries()) {
    const sun = new THREE.Mesh(sphere, new THREE.MeshBasicMaterial({ color: sys.color, transparent: true, opacity: sys.outside ? 0.5 : 1 }))
    sun.scale.setScalar(sys.sunR)
    sun.position.copy(sys.center)
    sun.userData = { sun: sys.ns }
    group.add(sun)
    pickables.push(sun)
    const corona = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: sys.color, transparent: true, opacity: sys.outside ? 0.3 : 0.7, blending: THREE.AdditiveBlending, depthWrite: false }))
    corona.scale.setScalar(sys.sunR * 7)
    corona.position.copy(sys.center)
    group.add(corona)
    if (i < MAX_LIGHTS) {
      const light = new THREE.PointLight(sys.color, 1400, 0, 2)
      light.position.copy(sys.center)
      group.add(light)
    }
    const label = el('g3-label sun', `${esc(sys.ns)}<small>${sys.planets.length} app${sys.planets.length === 1 ? '' : 's'} · ${sys.pods} pod${sys.pods === 1 ? '' : 's'}</small>`)
    label.style.setProperty('--c', `#${sys.color.toString(16).padStart(6, '0')}`)
    labels.appendChild(label)
    domLabels.push(label)
    suns.push({ sys, body: sun, corona, label })

    for (const g of sys.planets) {
      // The orbit, drawn once: the star does not move.
      const ring: number[] = []
      const v = new THREE.Vector3()
      for (let k = 0; k <= 128; k++) {
        planetPos({ ...g, phase: 0, speed: 1 }, (k / 128) * Math.PI * 2, v)
        ring.push(v.x, v.y, v.z)
      }
      const orbitGeo = new THREE.BufferGeometry()
      orbitGeo.setAttribute('position', new THREE.Float32BufferAttribute(ring, 3))
      group.add(new THREE.Line(orbitGeo, new THREE.LineBasicMaterial({ color: sys.color, transparent: true, opacity: 0.13, depthWrite: false })))

      const a = g.app
      const hex = HEALTH_HEX[a.health]
      const pivot = new THREE.Group()
      const mat = new THREE.MeshStandardMaterial({
        color: hex,
        emissive: hex,
        emissiveIntensity: a.health === 'bad' ? 0.55 : 0.22,
        roughness: 0.55,
        metalness: 0.1,
        transparent: true,
        wireframe: a.scaled,
      })
      const body = new THREE.Mesh(sphere, mat)
      body.scale.setScalar(g.radius)
      body.rotation.z = 0.4
      body.userData = { planet: a.key }
      pivot.add(body)
      pickables.push(body)

      const glowS = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: hex, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }))
      glowS.scale.setScalar(g.radius * 4.2)
      pivot.add(glowS)

      // Saturn rings for restarts: the more restarts, the wider.
      let ringMesh: THREE.Mesh | null = null
      if (g.restarts > 0) {
        const w = Math.min(1.6, 0.3 + Math.log2(g.restarts + 1) * 0.25)
        ringMesh = new THREE.Mesh(
          new THREE.RingGeometry(g.radius * 1.45, g.radius * 1.45 + w, 64),
          new THREE.MeshBasicMaterial({ color: 0xb45309, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false }),
        )
        ringMesh.rotation.x = Math.PI / 2 - 0.75
        pivot.add(ringMesh)
      }

      // Shockwaves for failing and degraded apps: a ring that always faces the camera.
      let shock: THREE.Mesh | null = null
      if (a.health === 'bad' || a.health === 'warn') {
        shock = new THREE.Mesh(shockGeo, new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }))
        pivot.add(shock)
      }

      const moons: Moon[] = a.pods.slice(0, MAX_MOONS).map((p, k) => {
        const m = new THREE.Mesh(moonGeo, moonMats[podHealth(p)])
        pivot.add(m)
        const seed = rand(`${p.namespace}/${p.name}`)
        return { mesh: m, r: g.radius + 1 + (k % 6) * 0.42 + Math.floor(k / 6) * 0.2, speed: 1.2 + seed * 0.9, phase: seed * Math.PI * 2, tilt: (seed - 0.5) * 1.6 }
      })

      group.add(pivot)
      const label = el('g3-label planet', `<i class="dot small ${a.health}"></i>${esc(a.name)}${a.scaled ? '<small>scaled to 0</small>' : ''}`)
      labels.appendChild(label)
      domLabels.push(label)
      planets.set(a.key, { g, pivot, body, mat, glow: glowS, shock, ring: ringMesh, moons, label, fade: 1 })
    }
  }

  // Links between planets: a curve lifted above the plane, rebuilt every frame as the planets move.
  const edges: EdgeObj[] = []
  for (const e of model.edges) {
    const from = planets.get(e.from)
    const to = planets.get(e.to)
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
    new THREE.PointsMaterial({ size: 1.7, map: glow, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true }),
  )
  packets.frustumCulled = false
  group.add(packets)

  return {
    model,
    reach,
    group,
    radius,
    planets,
    suns,
    edges,
    packets,
    packetPos,
    packetCol,
    pickables,
    dispose: () => {
      group.traverse((o) => {
        const m = o as THREE.Mesh
        m.geometry?.dispose()
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : []
        for (const x of mats) x.dispose()
      })
      for (const x of Object.values(moonMats)) x.dispose()
      for (const d of domLabels) d.remove()
    },
  }
}

/* ---------------------------------------------------------------- the engine: renderer, camera, loop */

interface EngineState {
  focus: string | null
  hover: string | null
  search: string
  paused: boolean
}

interface Engine {
  set: (s: Partial<EngineState>) => void
  setWorld: (m: Model, r: Reach) => void
  /** Follow a planet; zoom: also ease to a close-up distance (off when only the data refreshed). */
  flyToPlanet: (key: string, zoom: boolean) => void
  flyToSun: (ns: string) => void
  unfollow: () => void
  reset: () => void
  setAutoRotate: (on: boolean) => void
  dispose: () => void
}

interface Callbacks {
  pickPlanet: (key: string | null) => void
  openPod: (key: string) => void
}

const matches = (a: MApp, q: string) => !q || [a.name, a.ns, ...a.helpers, a.health, ...a.pods.map((p) => p.status)].some((s) => s.toLowerCase().includes(q))

function createEngine(host: HTMLDivElement, labels: HTMLDivElement, cb: { current: Callbacks }): Engine {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
  renderer.domElement.className = 'g3-gl'
  host.prepend(renderer.domElement)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x05050d)
  scene.fog = new THREE.FogExp2(0x05050d, 0.0011)
  scene.add(new THREE.AmbientLight(0xb4b4ff, 0.55))

  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 4000)
  camera.position.set(0, 400, 900)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  controls.minDistance = 3
  controls.maxDistance = 1400
  controls.autoRotateSpeed = 0.35

  const composer = new EffectComposer(renderer)
  composer.addPass(new RenderPass(scene, camera))
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.95, 0.55, 0.12)
  composer.addPass(bloom)
  composer.addPass(new OutputPass())

  // Background stars, far beyond the fog.
  const starN = 3000
  const sp = new Float32Array(starN * 3)
  const sc = new Float32Array(starN * 3)
  const tint = [new THREE.Color(0xffffff), new THREE.Color(0xc4b5fd), new THREE.Color(0x93c5fd), new THREE.Color(0xf9a8d4)]
  for (let i = 0; i < starN; i++) {
    const r = 900 + Math.random() * 1500
    const th = Math.random() * Math.PI * 2
    const ph = Math.acos(2 * Math.random() - 1)
    sp.set([r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th)], i * 3)
    const c = tint[i % 4]
    const k = 0.15 + Math.random() ** 3 * 0.6
    sc.set([c.r * k, c.g * k, c.b * k], i * 3)
  }
  const starGeo = new THREE.BufferGeometry()
  starGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3))
  starGeo.setAttribute('color', new THREE.BufferAttribute(sc, 3))
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ size: 1.1, sizeAttenuation: false, vertexColors: true, fog: false, transparent: true, opacity: 0.55 }))
  scene.add(stars)

  const glow = glowTexture()
  const state: EngineState = { focus: null, hover: null, search: '', paused: false }
  let world: World | null = null
  let home = new THREE.Vector3(0, 120, 260)

  // Camera moves: follow a target (a moving planet or a star) and ease to a distance; or glide home.
  const fly = { get: null as null | (() => THREE.Vector3), dist: 0, t: 1, home: false }

  const resize = () => {
    const w = host.clientWidth
    const h = host.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h)
    composer.setSize(w, h)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  const ro = new ResizeObserver(resize)
  ro.observe(host)
  resize()

  /* picking: a click is a pointerup close to its pointerdown, so dragging the camera never selects */
  const ray = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  const pick = (ev: PointerEvent | MouseEvent) => {
    if (!world) return null
    const r = renderer.domElement.getBoundingClientRect()
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1)
    ray.setFromCamera(ndc, camera)
    const hit = ray.intersectObjects(world.pickables, false)[0]
    return hit ? (hit.object.userData as { planet?: string; sun?: string }) : null
  }
  let down: { x: number; y: number } | null = null
  const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY })
  const onUp = (e: PointerEvent) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return
    down = null
    const h = pick(e)
    if (h?.planet) cb.current.pickPlanet(h.planet)
    else if (h?.sun) {
      cb.current.pickPlanet(null)
      api.flyToSun(h.sun)
    } else cb.current.pickPlanet(null)
  }
  const onMove = (e: PointerEvent) => {
    if (e.buttons) return
    const h = pick(e)
    state.hover = h?.planet ?? null
    renderer.domElement.style.cursor = h ? 'pointer' : ''
  }
  const onLeave = () => (state.hover = null)
  const onDbl = (e: MouseEvent) => {
    const h = pick(e)
    if (h?.planet) cb.current.openPod(h.planet)
  }
  const dom = renderer.domElement
  dom.addEventListener('pointerdown', onDown)
  dom.addEventListener('pointerup', onUp)
  dom.addEventListener('pointermove', onMove)
  dom.addEventListener('pointerleave', onLeave)
  dom.addEventListener('dblclick', onDbl)

  /* the frame */
  const clock = new THREE.Clock()
  let sim = 0
  let real = 0
  const A = new THREE.Vector3()
  const B = new THREE.Vector3()
  const C = new THREE.Vector3()
  const P = new THREE.Vector3()
  const tmp = new THREE.Vector3()
  const cEdge = new THREE.Color(EDGE_HEX)
  const cNeeds = new THREE.Color(NEEDS_HEX)
  const cImpact = new THREE.Color(IMPACT_HEX)
  const cBad = new THREE.Color(HEALTH_HEX.bad)
  const cPacket = new THREE.Color(0xfbcfe8)
  let raf = 0

  const place = (label: HTMLElement, pos: THREE.Vector3, show: boolean, w: number, h: number, alpha = 1) => {
    if (!show) {
      label.style.opacity = '0'
      return
    }
    tmp.copy(pos).project(camera)
    if (tmp.z > 1 || tmp.x < -1.2 || tmp.x > 1.2 || tmp.y < -1.2 || tmp.y > 1.2) {
      label.style.opacity = '0'
      return
    }
    label.style.opacity = String(alpha)
    label.style.transform = `translate(${((tmp.x + 1) / 2) * w}px, ${((1 - tmp.y) / 2) * h}px) translate(-50%, -100%)`
  }

  const frame = () => {
    raf = requestAnimationFrame(frame)
    const dt = Math.min(clock.getDelta(), 0.1)
    real += dt
    if (!state.paused) sim += dt
    const w = world
    const W = host.clientWidth
    const H = host.clientHeight

    if (w) {
      const q = state.search.trim().toLowerCase()
      const active = state.hover && w.planets.has(state.hover) ? state.hover : state.focus && w.planets.has(state.focus) ? state.focus : null
      const needs = active ? w.reach.down.get(active) : undefined
      const impacted = active ? w.reach.up.get(active) : undefined
      const roleOf = (k: string): Role => (!active ? '' : k === active ? 'sel' : needs?.has(k) ? 'needs' : impacted?.has(k) ? 'impacted' : 'dim')

      for (const s of w.suns) {
        const pulse = 1 + Math.sin(real * 1.3 + s.sys.center.x) * 0.03
        s.body.scale.setScalar(s.sys.sunR * pulse)
        s.corona.scale.setScalar(s.sys.sunR * (6.5 + Math.sin(real * 0.9 + s.sys.center.z) * 0.6))
        tmp.copy(s.sys.center)
        tmp.y += s.sys.sunR * 1.6
        const near = camera.position.distanceTo(s.sys.center)
        place(s.label, tmp, true, W, H, Math.max(0.35, Math.min(1, 900 / near / 4)))
      }

      for (const [k, p] of w.planets) {
        const a = p.g.app
        planetPos(p.g, sim, p.pivot.position)
        p.body.rotation.y += dt * 0.35
        if (p.ring) p.ring.rotation.z += dt * 0.1
        for (const m of p.moons) {
          const ang = m.phase + sim * m.speed
          m.mesh.position.set(Math.cos(ang) * m.r, Math.sin(ang) * m.r * Math.sin(m.tilt), Math.sin(ang) * m.r * Math.cos(m.tilt))
        }

        const role = roleOf(k)
        const dim = role === 'dim' || (q && !matches(a, q))
        const goal = dim ? 0.1 : a.outside ? 0.55 : 1
        p.fade += (goal - p.fade) * Math.min(1, dt * 8)
        p.mat.opacity = p.fade
        p.mat.emissiveIntensity = role === 'sel' ? 0.45 : role === 'needs' || role === 'impacted' ? 0.4 : a.health === 'bad' ? 0.55 : 0.22
        // Apps leaning on a sick app flicker.
        const risky = w.reach.risk.has(k)
        const flicker = risky ? 0.55 + 0.45 * Math.abs(Math.sin(real * 7 + p.g.phase)) : 1
        const gm = p.glow.material as THREE.SpriteMaterial
        gm.opacity = 0.5 * p.fade * flicker
        gm.color.setHex(role === 'needs' ? NEEDS_HEX : role === 'impacted' ? IMPACT_HEX : HEALTH_HEX[a.health])
        p.glow.scale.setScalar(p.g.radius * (role === 'sel' ? 6 : 4.2))
        for (const m of p.moons) (m.mesh.visible = p.fade > 0.3)
        if (p.ring) (p.ring.material as THREE.MeshBasicMaterial).opacity = 0.3 * p.fade

        if (p.shock) {
          const period = a.health === 'bad' ? 1.6 : 3.2
          const t = ((real + p.g.phase) % period) / period
          p.shock.quaternion.copy(camera.quaternion)
          p.shock.scale.setScalar(p.g.radius * (1.2 + t * (a.health === 'bad' ? 6 : 3.5)))
          ;(p.shock.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.85 * p.fade
        }

        const close = camera.position.distanceTo(p.pivot.position) < 90
        const show = !dim && (role !== '' || state.hover === k || a.health === 'bad' || close)
        tmp.copy(p.pivot.position)
        tmp.y += p.g.radius + 0.8
        p.label.classList.toggle('sel', role === 'sel')
        p.label.classList.toggle('needs', role === 'needs')
        p.label.classList.toggle('impacted', role === 'impacted')
        place(p.label, tmp, show, W, H)
      }

      let pi = 0
      for (const e of w.edges) {
        A.copy(e.from.pivot.position)
        B.copy(e.to.pivot.position)
        const d = A.distanceTo(B)
        C.addVectors(A, B).multiplyScalar(0.5)
        C.y += d * 0.3 + 3
        for (let i = 0; i <= SEG; i++) {
          const s = i / SEG
          const u = 1 - s
          e.pts[i * 3] = u * u * A.x + 2 * u * s * C.x + s * s * B.x
          e.pts[i * 3 + 1] = u * u * A.y + 2 * u * s * C.y + s * s * B.y
          e.pts[i * 3 + 2] = u * u * A.z + 2 * u * s * C.z + s * s * B.z
        }
        e.geo.attributes.position.needsUpdate = true

        let role: Role = ''
        if (active) {
          if ((e.e.from === active || needs?.has(e.e.from)) && needs?.has(e.e.to)) role = 'needs'
          else if ((e.e.to === active || impacted?.has(e.e.to)) && impacted?.has(e.e.from)) role = 'impacted'
          else role = 'dim'
        }
        const fade = Math.min(e.from.fade, e.to.fade)
        e.mat.color.copy(role === 'needs' ? cNeeds : role === 'impacted' ? cImpact : cEdge)
        e.mat.opacity = role === 'dim' ? 0.03 : role ? 0.95 : (e.e.helper ? 0.12 : 0.32) * fade

        // Packets: caller → callee. Into a failing app they turn rose; into an app at 0 they fade out on the way.
        const target = e.to.g.app
        const dead = target.scaled
        for (const off of e.packets) {
          const s = (sim * 0.22 + off) % 1
          const u = 1 - s
          P.set(
            u * u * A.x + 2 * u * s * C.x + s * s * B.x,
            u * u * A.y + 2 * u * s * C.y + s * s * B.y,
            u * u * A.z + 2 * u * s * C.z + s * s * B.z,
          )
          let k = role === 'dim' ? 0.05 : fade
          if (dead && s > 0.6) k *= Math.max(0, 1 - (s - 0.6) / 0.25)
          const col = role === 'needs' ? cNeeds : role === 'impacted' ? cImpact : target.health === 'bad' ? cBad : cPacket
          w.packetPos.set([P.x, P.y, P.z], pi * 3)
          w.packetCol.set([col.r * k, col.g * k, col.b * k], pi * 3)
          pi++
        }
      }
      w.packets.geometry.attributes.position.needsUpdate = true
      w.packets.geometry.attributes.color.needsUpdate = true
    }

    if (fly.get) {
      const goal = fly.get()
      // Easing by time, not by frame: the same glide at 30 or 144 fps.
      const ease = (rate: number) => 1 - Math.exp(-dt * rate)
      tmp.subVectors(goal, controls.target).multiplyScalar(ease(fly.t < 1 ? 5 : 14))
      controls.target.add(tmp)
      camera.position.add(tmp)
      if (fly.t < 1) {
        fly.t += dt / 1.6
        tmp.subVectors(camera.position, controls.target)
        const len = tmp.length()
        camera.position.copy(controls.target).addScaledVector(tmp.normalize(), len + (fly.dist - len) * ease(4))
        if (fly.home) camera.position.lerp(home, ease(3))
      } else if (fly.home) fly.get = null
    }
    stars.rotation.y += dt * 0.004
    controls.update(dt)
    composer.render(dt)
  }
  raf = requestAnimationFrame(frame)

  const go = (get: () => THREE.Vector3, dist: number, isHome = false) => Object.assign(fly, { get, dist, t: 0, home: isHome })

  const api: Engine = {
    set: (s) => Object.assign(state, s),
    setWorld: (m, r) => {
      const first = !world
      if (world) {
        scene.remove(world.group)
        world.dispose()
      }
      world = buildWorld(m, r, labels, glow)
      scene.add(world.group)
      fog()
      const R = Math.max(40, world.radius)
      home = new THREE.Vector3(0, R * 0.75, R * 1.55)
      // The first frame: a warp in from deep space.
      if (first) {
        camera.position.copy(home).multiplyScalar(4)
        go(() => new THREE.Vector3(), home.length(), true)
      }
    },
    flyToPlanet: (key, zoom) => {
      const p = world?.planets.get(key)
      if (!p) return
      if (zoom) go(() => p.pivot.position, p.g.radius * 7 + 12)
      else if (fly.get && !fly.home) fly.get = () => p.pivot.position
    },
    flyToSun: (ns) => {
      const s = world?.suns.find((x) => x.sys.ns === ns)
      if (s) go(() => s.sys.center, s.sys.extent * 2.4)
    },
    unfollow: () => {
      if (!fly.home) fly.get = null
    },
    reset: () => go(() => new THREE.Vector3(), home.length(), true),
    setAutoRotate: (on) => (controls.autoRotate = on),
    dispose: () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      dom.removeEventListener('pointerdown', onDown)
      dom.removeEventListener('pointerup', onUp)
      dom.removeEventListener('pointermove', onMove)
      dom.removeEventListener('pointerleave', onLeave)
      dom.removeEventListener('dblclick', onDbl)
      world?.dispose()
      starGeo.dispose()
      ;(stars.material as THREE.Material).dispose()
      glow.dispose()
      controls.dispose()
      composer.dispose()
      renderer.dispose()
      dom.remove()
    },
  }
  // A thin fog for small clusters and a thinner one for big ones, so far systems fade but stay readable.
  const fog = () => ((scene.fog as THREE.FogExp2).density = 0.25 / Math.max(120, world?.radius ?? 120) / 2)
  return api
}

/* ---------------------------------------------------------------- React */

export default function Galaxy3D({ allPods, scaledDown, connections, namespaces, search, loading, error, onSelect, onClosePod, compact }: Props) {
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const labelsRef = useRef<HTMLDivElement>(null)
  const [engine, setEngine] = useState<Engine | null>(null)
  const [glError, setGlError] = useState<string | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const [paused, setPaused] = useState(false)
  const [spin, setSpin] = useState(false)
  const [tour, setTour] = useState(false)

  const model = useMemo(() => buildModel(allPods, scaledDown, connections ?? [], namespaces), [allPods, scaledDown, connections, namespaces])
  const reach = useMemo(() => reachability(model.apps, model.edges), [model])
  // Rebuild the scene only when something visible changed, not on every poll.
  const sig = useMemo(() => {
    const apps = [...model.apps.values(), ...model.lonely.values()].map((a) => `${a.key}|${a.health}|${a.scaled}|${a.outside}|${a.pods.map((p) => `${p.name}:${podHealth(p)}:${p.restarts}`).join(',')}`)
    return `${apps.sort().join(';')}#${model.edges.map((e) => `${e.from}>${e.to}:${e.helper}`).sort().join(';')}`
  }, [model])
  const latest = useRef({ model, reach })
  const cb = useRef<Callbacks>({ pickPlanet: () => {}, openPod: () => {} })
  useLayoutEffect(() => {
    latest.current = { model, reach }
    cb.current = {
    pickPlanet: (key) => {
      setTour(false)
      if (key && compact) onClosePod()
      setFocus((f) => (key && f === key && !compact ? null : key))
    },
    openPod: (key) => {
      const a = latest.current.model.apps.get(key) ?? latest.current.model.lonely.get(key)
      if (a?.pods[0]) onSelect(a.pods[0])
    },
    }
  })

  const ready = !!connections
  useEffect(() => {
    if (!host || !labelsRef.current || !ready) return
    let e: Engine
    try {
      e = createEngine(host, labelsRef.current, cb)
    } catch (err) {
      setGlError(err instanceof Error ? err.message : String(err))
      return
    }
    setEngine(e)
    return () => {
      e.dispose()
      setEngine(null)
    }
  }, [host, ready])

  useEffect(() => {
    if (engine) engine.setWorld(latest.current.model, latest.current.reach)
  }, [engine, sig])

  useEffect(() => {
    if (!engine) return
    engine.set({ search, paused })
    engine.setAutoRotate(spin)
  }, [engine, search, paused, spin])

  const known = (k: string | null) => !!k && (model.apps.has(k) || model.lonely.has(k))
  const current = known(focus) ? focus : null
  // A new focus flies there; a data refresh rebuilt the planets, so the camera re-attaches without zooming.
  const flown = useRef<string | null>(null)
  useEffect(() => {
    if (!engine) return
    engine.set({ focus: current })
    if (current) engine.flyToPlanet(current, flown.current !== current)
    else engine.unfollow()
    flown.current = current
  }, [engine, current, sig])
  useEffect(() => () => void (flown.current = null), [engine])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setFocus(null)
      setTour(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // The tour: the sickest apps first, a few seconds each.
  const order = useMemo(
    () =>
      [...model.apps.values(), ...model.lonely.values()]
        .filter((a) => !a.outside)
        .sort((x, y) => SEVERITY[y.health] - SEVERITY[x.health] || (reach.up.get(y.key)?.size ?? 0) - (reach.up.get(x.key)?.size ?? 0) || x.key.localeCompare(y.key))
        .map((a) => a.key),
    [model, reach],
  )
  useEffect(() => {
    if (!tour || !order.length) return
    let i = 0
    const id = setInterval(() => setFocus(order[++i % order.length]), 5000)
    return () => clearInterval(id)
  }, [tour, order])

  const all = [...model.apps.values(), ...model.lonely.values()]
  const counts = {
    ns: new Set(all.map((a) => a.ns)).size,
    apps: all.length,
    pods: all.reduce((n, a) => n + a.pods.length, 0),
    links: model.edges.length,
    bad: all.filter((a) => a.health === 'bad').length,
    risk: reach.risk.size,
  }
  const sel = current ? (model.apps.get(current) ?? model.lonely.get(current)!) : null

  return (
    <div className={`galaxy space ${compact ? 'compact' : ''}`}>
      <div ref={setHost} className="g3-host">
        <div ref={labelsRef} className="g3-labels" />
      </div>
      {glError ? (
        <div className="space-empty">3D needs WebGL, which this browser could not start: {glError}</div>
      ) : error && !connections ? (
        <div className="space-empty">Could not load connections: {error}</div>
      ) : loading || !connections ? (
        <div className="space-empty">Charting the galaxy…</div>
      ) : all.length === 0 ? (
        <div className="space-empty">No apps in these namespaces.</div>
      ) : null}

      <div className="g3-hud">
        <b>{counts.ns}</b> star{counts.ns === 1 ? '' : 's'} · <b>{counts.apps}</b> planets · <b>{counts.pods}</b> moons · <b>{counts.links}</b> links
        {counts.bad > 0 && <span className="bad-text"> · {counts.bad} failing</span>}
        {counts.risk > 0 && <span className="warn-text"> · {counts.risk} at risk</span>}
      </div>

      <div className="space-legend g3-legend">
        <span><i className="lg-sun" />namespace</span>
        <span><i className="lg-planet" />app</span>
        <span><i className="lg-moon" />pod</span>
        <span><i className="lg-ring" />restarts</span>
        <span><i className="lg-shock" />failing</span>
        <span><i className="lg-edge" />depends on</span>
      </div>

      <div className="space-controls g3-controls">
        <button onClick={() => engine?.reset()} title="Back to the whole galaxy">⌂</button>
        <button className={paused ? 'on' : ''} onClick={() => setPaused((v) => !v)} title={paused ? 'Let the planets move again' : 'Freeze the orbits'}>
          {paused ? '▶' : '❚❚'}
        </button>
        <button className={spin ? 'on' : ''} onClick={() => setSpin((v) => !v)} title="Spin the camera round the galaxy">⟳</button>
        <button
          className={tour ? 'on' : ''}
          onClick={() => {
            if (!tour && order.length) setFocus(order[0])
            setTour(!tour)
          }}
          title="Tour: fly from app to app, failing ones first (Esc stops)">
          ✈
        </button>
      </div>

      {sel && <Card app={sel} model={model} reach={reach} onPick={setFocus} onSelect={onSelect} onClose={() => setFocus(null)} tour={tour} />}
    </div>
  )
}

function Card({ app, model, reach, onPick, onSelect, onClose, tour }: {
  app: MApp
  model: Model
  reach: Reach
  onPick: (k: string) => void
  onSelect: (p: PodSummary) => void
  onClose: () => void
  tour: boolean
}) {
  const name = (k: string) => (model.apps.get(k) ?? model.lonely.get(k))?.name ?? k
  const out = model.edges.filter((e) => e.from === app.key)
  const inc = model.edges.filter((e) => e.to === app.key)
  const blast = reach.up.get(app.key)?.size ?? 0
  const risk = reach.risk.get(app.key)
  const restarts = app.pods.reduce((n, p) => n + p.restarts, 0)
  return (
    <div className="g3-card">
      <div className="g3-card-head">
        <span className={`dot ${app.health}`} />
        <div>
          <b>{app.name}</b>
          <small>{app.ns}{app.helpers.length ? ` · with ${app.helpers.join(', ')}` : ''}</small>
        </div>
        <button className="icon" onClick={onClose} title="Close (Esc)">✕</button>
      </div>
      <div className="g3-facts">
        <span className={`${app.health}-text`}>{app.scaled ? 'Scaled to 0' : HEALTH_LABEL[app.health]}</span>
        <span>{app.pods.length} pod{app.pods.length === 1 ? '' : 's'}</span>
        {restarts > 0 && <span className="warn-text">{restarts} restart{restarts === 1 ? '' : 's'}</span>}
        {tour && <span className="g3-touring">touring</span>}
      </div>
      {blast > 0 && (
        <div className="g3-blast">
          Blast radius: <b>{blast}</b> app{blast === 1 ? '' : 's'} go{blast === 1 ? 'es' : ''} down with it
        </div>
      )}
      {risk && (
        <div className="g3-risk">
          At risk: leans on {risk.map((k) => name(k)).join(', ')}
        </div>
      )}
      {out.length > 0 && (
        <div className="g3-links">
          <h4>Depends on</h4>
          {out.map((e) => (
            <button key={e.to} className="needs" onClick={() => onPick(e.to)} title={e.via.join('\n')}>→ {name(e.to)}</button>
          ))}
        </div>
      )}
      {inc.length > 0 && (
        <div className="g3-links">
          <h4>Used by</h4>
          {inc.map((e) => (
            <button key={e.from} className="impacted" onClick={() => onPick(e.from)} title={e.via.join('\n')}>← {name(e.from)}</button>
          ))}
        </div>
      )}
      {app.pods.length > 0 && (
        <div className="g3-pods">
          <h4>Moons</h4>
          {app.pods.slice(0, 10).map((p) => (
            <button key={p.name} onClick={() => onSelect(p)} title="Open the pod">
              <span className={`dot small ${podHealth(p)}`} />
              <span className="g3-pod-name">{p.name}</span>
              <span className="muted">{p.status}{p.restarts ? ` · ↻${p.restarts}` : ''}</span>
            </button>
          ))}
          {app.pods.length > 10 && <span className="muted">+{app.pods.length - 10} more</span>}
        </div>
      )}
    </div>
  )
}
