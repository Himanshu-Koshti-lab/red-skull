import * as THREE from 'three'
import { podHealth, type Health } from '../../api'
import type { MApp, Model, Reach } from '../depModel'
import { appLabel, buildLinks, cssHex, disposer, esc, HEALTH_HEX, label, nsHex, rand, shockRing, type Landmark, type Unit, type World } from './shared'

/*
 * Galaxy: every namespace is a star; its apps are planets on tilted orbits around it, sized by pod count and
 * coloured by health; every pod is a moon. A ring round a planet means its pods restarted.
 */

const MAX_LIGHTS = 10
const MAX_MOONS = 24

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

function layout(model: Model, apps: MApp[]): { systems: GSystem[]; radius: number } {
  const byNs = new Map<string, MApp[]>()
  for (const a of apps) byNs.set(a.ns, [...(byNs.get(a.ns) ?? []), a])
  const systems: GSystem[] = [...byNs.keys()].sort().map((ns) => {
    const list = byNs.get(ns)!.sort((x, y) => x.name.localeCompare(y.name))
    const pods = list.reduce((n, a) => n + a.pods.length, 0)
    const sunR = Math.min(6, 2.2 + Math.sqrt(pods) * 0.45)
    const sys: GSystem = { ns, color: nsHex(model, ns), center: new THREE.Vector3(), sunR, extent: 0, pods, outside: list.every((a) => a.outside), planets: [] }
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
  const R = Math.max(circ / (2 * Math.PI), systems[0].extent + systems[1].extent)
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

export function buildGalaxy(model: Model, reach: Reach, host: HTMLElement, glow: THREE.Texture): World {
  const group = new THREE.Group()
  const { systems, radius } = layout(model, [...model.apps.values(), ...model.lonely.values()])
  const units = new Map<string, Unit>()
  const landmarks: Landmark[] = []
  const pickables: THREE.Object3D[] = []
  const labels: HTMLElement[] = []

  const sphere = new THREE.SphereGeometry(1, 40, 24)
  const moonGeo = new THREE.SphereGeometry(0.26, 12, 8)
  const shockGeo = new THREE.RingGeometry(0.94, 1, 72)
  const moonMats = Object.fromEntries(
    (Object.keys(HEALTH_HEX) as Health[]).map((h) => [h, new THREE.MeshStandardMaterial({ color: HEALTH_HEX[h], emissive: HEALTH_HEX[h], emissiveIntensity: 0.5, roughness: 0.5 })]),
  ) as Record<Health, THREE.MeshStandardMaterial>

  group.add(new THREE.AmbientLight(0xb4b4ff, 0.55))
  // A floor grid under the galaxy, for a sense of depth when the camera tilts.
  const grid = new THREE.PolarGridHelper(radius * 1.25, 16, 10, 96, 0x6d5dfc, 0x2a2a55)
  const gridMat = grid.material as THREE.Material
  gridMat.transparent = true
  gridMat.opacity = 0.16
  grid.position.y = -14
  group.add(grid)

  const suns: { body: THREE.Mesh; corona: THREE.Sprite; sys: GSystem }[] = []
  const moving: { g: GPlanet; pivot: THREE.Group; body: THREE.Mesh; ring: THREE.Mesh | null; moons: { mesh: THREE.Mesh; r: number; speed: number; phase: number; tilt: number }[] }[] = []

  for (const [i, sys] of systems.entries()) {
    const sun = new THREE.Mesh(sphere, new THREE.MeshBasicMaterial({ color: sys.color, transparent: true, opacity: sys.outside ? 0.5 : 1 }))
    sun.scale.setScalar(sys.sunR)
    sun.position.copy(sys.center)
    sun.userData = { landmark: sys.ns }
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
    const n = sys.planets.length
    const l = label(host, labels, 'g3-label sun', `${esc(sys.ns)}<small>${n} app${n === 1 ? '' : 's'} · ${sys.pods} pod${sys.pods === 1 ? '' : 's'}</small>`)
    l.style.setProperty('--c', cssHex(sys.color))
    landmarks.push({ ns: sys.ns, center: sys.center, extent: sys.extent, labelY: sys.sunR * 1.6, label: l })
    suns.push({ body: sun, corona, sys })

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
      const emissive = a.health === 'bad' ? 0.55 : 0.22
      const mat = new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: emissive, roughness: 0.55, metalness: 0.1, transparent: true, wireframe: a.scaled })
      const body = new THREE.Mesh(sphere, mat)
      body.scale.setScalar(g.radius)
      body.rotation.z = 0.4
      body.userData = { unit: a.key }
      pivot.add(body)
      pickables.push(body)

      const glowS = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: hex, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }))
      glowS.scale.setScalar(g.radius * 4.2)
      pivot.add(glowS)

      const fadeMats: Unit['fadeMats'] = [{ m: mat, base: 1 }]
      // Saturn rings for restarts: the more restarts, the wider.
      let ringMesh: THREE.Mesh | null = null
      if (g.restarts > 0) {
        const w = Math.min(1.6, 0.3 + Math.log2(g.restarts + 1) * 0.25)
        const rm = new THREE.MeshBasicMaterial({ color: 0xb45309, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false })
        ringMesh = new THREE.Mesh(new THREE.RingGeometry(g.radius * 1.45, g.radius * 1.45 + w, 64), rm)
        ringMesh.rotation.x = Math.PI / 2 - 0.75
        pivot.add(ringMesh)
        fadeMats.push({ m: rm, base: 0.3 })
      }

      const shock = shockRing(shockGeo, a)
      if (shock) pivot.add(shock)

      const moons = a.pods.slice(0, MAX_MOONS).map((p, k) => {
        const m = new THREE.Mesh(moonGeo, moonMats[podHealth(p)])
        pivot.add(m)
        const seed = rand(`${p.namespace}/${p.name}`)
        return { mesh: m, r: g.radius + 1 + (k % 6) * 0.42 + Math.floor(k / 6) * 0.2, speed: 1.2 + seed * 0.9, phase: seed * Math.PI * 2, tilt: (seed - 0.5) * 1.6 }
      })

      group.add(pivot)
      moving.push({ g, pivot, body, ring: ringMesh, moons })
      units.set(a.key, {
        key: a.key,
        app: a,
        pivot,
        top: 0,
        labelY: g.radius + 0.8,
        size: g.radius,
        phase: g.phase,
        body: mat,
        emissive,
        glow: glowS,
        shock,
        shockFlat: false,
        fadeMats,
        hide: moons.map((m) => m.mesh),
        label: label(host, labels, 'g3-label planet', appLabel(a)),
        fade: 1,
        focusDist: g.radius * 7 + 12,
      })
    }
  }

  const links = buildLinks(group, model, units, glow, 1.7)
  const R = Math.max(40, radius)
  return {
    reach,
    group,
    home: new THREE.Vector3(0, R * 0.75, R * 1.55),
    lookAt: new THREE.Vector3(),
    maxPolar: Math.PI,
    fog: 0.125 / Math.max(120, radius),
    units,
    landmarks,
    lift: [0.3, 3],
    ...links,
    pickables,
    tick: (dt, sim, real) => {
      for (const s of suns) {
        s.body.scale.setScalar(s.sys.sunR * (1 + Math.sin(real * 1.3 + s.sys.center.x) * 0.03))
        s.corona.scale.setScalar(s.sys.sunR * (6.5 + Math.sin(real * 0.9 + s.sys.center.z) * 0.6))
      }
      for (const p of moving) {
        planetPos(p.g, sim, p.pivot.position)
        p.body.rotation.y += dt * 0.35
        if (p.ring) p.ring.rotation.z += dt * 0.1
        for (const m of p.moons) {
          const ang = m.phase + sim * m.speed
          m.mesh.position.set(Math.cos(ang) * m.r, Math.sin(ang) * m.r * Math.sin(m.tilt), Math.sin(ang) * m.r * Math.cos(m.tilt))
        }
      }
    },
    dispose: disposer(group, labels, Object.values(moonMats)),
  }
}
