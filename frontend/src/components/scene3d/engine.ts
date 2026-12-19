import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import type { MApp, Model, Reach } from '../depModel'
import { buildCity } from './city'
import { buildGalaxy } from './galaxy'
import { EDGE_HEX, glowTexture, HEALTH_HEX, IMPACT_HEX, NEEDS_HEX, SEG, type Mode, type World } from './shared'

/*
 * Runs a World: renderer, camera and controls, bloom, background stars, picking, and every frame the parts both
 * views share: fading by focus and filter, the blast-radius colours, shockwaves, labels, links and packets, and
 * the camera gliding to and following what was clicked.
 */

type Role = '' | 'sel' | 'needs' | 'impacted' | 'dim'

export interface EngineState {
  focus: string | null
  hover: string | null
  search: string
  paused: boolean
}

export interface Engine {
  set: (s: Partial<EngineState>) => void
  setWorld: (m: Model, r: Reach) => void
  /** Follow a unit; zoom: also ease to a close-up distance (off when only the data refreshed). */
  flyTo: (key: string, zoom: boolean) => void
  unfollow: () => void
  reset: () => void
  setAutoRotate: (on: boolean) => void
  dispose: () => void
}

export interface Callbacks {
  pick: (key: string | null) => void
  open: (key: string) => void
}

const matches = (a: MApp, q: string) => !q || [a.name, a.ns, ...a.helpers, a.health, ...a.pods.map((p) => p.status)].some((s) => s.toLowerCase().includes(q))

export function createEngine(mode: Mode, host: HTMLDivElement, labels: HTMLDivElement, cb: { current: Callbacks }): Engine {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
  renderer.domElement.className = 'g3-gl'
  host.prepend(renderer.domElement)

  const bg = mode === 'city' ? 0x070814 : 0x05050d
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(bg)
  scene.fog = new THREE.FogExp2(bg, 0.001)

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
  composer.addPass(mode === 'city' ? new UnrealBloomPass(new THREE.Vector2(256, 256), 0.8, 0.5, 0.18) : new UnrealBloomPass(new THREE.Vector2(256, 256), 0.95, 0.55, 0.12))
  composer.addPass(new OutputPass())

  // Background stars, far beyond the fog; above the horizon only in the city.
  const starN = 3000
  const sp = new Float32Array(starN * 3)
  const sc = new Float32Array(starN * 3)
  const tint = [new THREE.Color(0xffffff), new THREE.Color(0xc4b5fd), new THREE.Color(0x93c5fd), new THREE.Color(0xf9a8d4)]
  for (let i = 0; i < starN; i++) {
    const r = 900 + Math.random() * 1500
    const th = Math.random() * Math.PI * 2
    const cos = mode === 'city' ? 0.05 + Math.random() * 0.95 : 2 * Math.random() - 1
    const ph = Math.acos(cos)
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
  let lookAt = new THREE.Vector3()

  // Camera moves: follow a target (a moving planet, a building, a namespace) and ease to a distance; or glide home.
  const fly = { get: null as null | (() => THREE.Vector3), dist: 0, t: 1, home: false }
  const go = (get: () => THREE.Vector3, dist: number, isHome = false) => Object.assign(fly, { get, dist, t: 0, home: isHome })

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
    return hit ? (hit.object.userData as { unit?: string; landmark?: string }) : null
  }
  let down: { x: number; y: number } | null = null
  const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY })
  const onUp = (e: PointerEvent) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return
    down = null
    const h = pick(e)
    if (h?.unit) return cb.current.pick(h.unit)
    cb.current.pick(null)
    const l = h?.landmark ? world?.landmarks.find((x) => x.ns === h.landmark) : undefined
    if (l) go(() => l.center, l.extent * 2.4)
  }
  const onMove = (e: PointerEvent) => {
    if (e.buttons) return
    const h = pick(e)
    state.hover = h?.unit ?? null
    renderer.domElement.style.cursor = h ? 'pointer' : ''
  }
  const onLeave = () => (state.hover = null)
  const onDbl = (e: MouseEvent) => {
    const h = pick(e)
    if (h?.unit) cb.current.open(h.unit)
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
      w.tick(dt, sim, real)
      const q = state.search.trim().toLowerCase()
      const active = state.hover && w.units.has(state.hover) ? state.hover : state.focus && w.units.has(state.focus) ? state.focus : null
      const needs = active ? w.reach.down.get(active) : undefined
      const impacted = active ? w.reach.up.get(active) : undefined
      const roleOf = (k: string): Role => (!active ? '' : k === active ? 'sel' : needs?.has(k) ? 'needs' : impacted?.has(k) ? 'impacted' : 'dim')

      for (const l of w.landmarks) {
        tmp.copy(l.center)
        tmp.y += l.labelY
        const near = camera.position.distanceTo(l.center)
        place(l.label, tmp, true, W, H, Math.max(0.35, Math.min(1, 900 / near / 4)))
      }

      for (const [k, u] of w.units) {
        const a = u.app
        const role = roleOf(k)
        const dim = role === 'dim' || (q && !matches(a, q))
        const goal = dim ? 0.1 : a.outside ? 0.55 : 1
        u.fade += (goal - u.fade) * Math.min(1, dt * 8)
        for (const f of u.fadeMats) f.m.opacity = f.base * u.fade
        for (const o of u.hide) o.visible = u.fade > 0.3
        // Apps leaning on a sick app flicker.
        const flicker = w.reach.risk.has(k) ? 0.55 + 0.45 * Math.abs(Math.sin(real * 7 + u.phase)) : 1
        const boost = role === 'sel' ? 2 : role === 'needs' || role === 'impacted' ? 1.6 : 1
        u.body.emissiveIntensity = Math.min(u.emissive * boost, u.glow ? 0.45 : 2.2) * (u.glow ? 1 : flicker)
        if (u.glow) {
          const gm = u.glow.material as THREE.SpriteMaterial
          gm.opacity = 0.5 * u.fade * flicker
          gm.color.setHex(role === 'needs' ? NEEDS_HEX : role === 'impacted' ? IMPACT_HEX : HEALTH_HEX[a.health])
          u.glow.scale.setScalar(u.size * (role === 'sel' ? 6 : 4.2))
        }
        if (u.shock) {
          const period = a.health === 'bad' ? 1.6 : 3.2
          const t = ((real + u.phase) % period) / period
          if (!u.shockFlat) u.shock.quaternion.copy(camera.quaternion)
          u.shock.scale.setScalar(u.size * (1.2 + t * (a.health === 'bad' ? 6 : 3.5)))
          ;(u.shock.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.85 * u.fade
        }

        const close = camera.position.distanceTo(u.pivot.position) < 90
        const show = !dim && (role !== '' || state.hover === k || a.health === 'bad' || close)
        tmp.copy(u.pivot.position)
        tmp.y += u.labelY
        u.label.classList.toggle('sel', role === 'sel')
        u.label.classList.toggle('needs', role === 'needs')
        u.label.classList.toggle('impacted', role === 'impacted')
        place(u.label, tmp, show, W, H)
      }

      let pi = 0
      for (const e of w.edges) {
        A.copy(e.from.pivot.position)
        A.y += e.from.top
        B.copy(e.to.pivot.position)
        B.y += e.to.top
        const d = A.distanceTo(B)
        C.addVectors(A, B).multiplyScalar(0.5)
        C.y += d * w.lift[0] + w.lift[1]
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
        const target = e.to.app
        for (const off of e.packets) {
          const s = (sim * 0.22 + off) % 1
          const u = 1 - s
          P.set(u * u * A.x + 2 * u * s * C.x + s * s * B.x, u * u * A.y + 2 * u * s * C.y + s * s * B.y, u * u * A.z + 2 * u * s * C.z + s * s * B.z)
          let k = role === 'dim' ? 0.05 : fade
          if (target.scaled && s > 0.6) k *= Math.max(0, 1 - (s - 0.6) / 0.25)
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
      // Easing by time, not by frame: the same glide at 30 or 144 fps.
      const ease = (rate: number) => 1 - Math.exp(-dt * rate)
      const goal = fly.get()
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

  return {
    set: (s) => Object.assign(state, s),
    setWorld: (m, r) => {
      const first = !world
      if (world) {
        scene.remove(world.group)
        world.dispose()
      }
      world = (mode === 'city' ? buildCity : buildGalaxy)(m, r, labels, glow)
      scene.add(world.group)
      ;(scene.fog as THREE.FogExp2).density = world.fog
      controls.maxPolarAngle = world.maxPolar
      home = world.home.clone()
      lookAt = world.lookAt.clone()
      // The first frame: a warp in from far away.
      if (first) {
        camera.position.copy(home).multiplyScalar(4)
        go(() => lookAt, home.distanceTo(lookAt), true)
      }
    },
    flyTo: (key, zoom) => {
      const u = world?.units.get(key)
      if (!u) return
      const at = () => tmp.copy(u.pivot.position).setY(u.pivot.position.y + u.top * 0.5)
      const target = new THREE.Vector3()
      const get = () => target.copy(at())
      if (zoom) go(get, u.focusDist)
      else if (fly.get && !fly.home) fly.get = get
    },
    unfollow: () => {
      if (!fly.home) fly.get = null
    },
    reset: () => go(() => lookAt, home.distanceTo(lookAt), true),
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
}
