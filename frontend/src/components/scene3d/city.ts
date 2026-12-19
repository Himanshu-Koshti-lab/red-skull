import * as THREE from 'three'
import { podHealth, type Health } from '../../api'
import type { MApp, Model, Reach } from '../depModel'
import { appLabel, buildLinks, cssHex, disposer, esc, HEALTH_HEX, label, nsHex, rand, shockRing, type Landmark, type Unit, type World } from './shared'

/*
 * City at night: every namespace is a district on the street grid; every app is a building on its own lot.
 * Apps nothing depends on are homes; the others are towers, taller the more apps lean on them, so the foundations
 * (databases, brokers, identity) make the skyline. Windows glow in the app's health colour, every pod is a light
 * on the roof, a blinking antenna means restarts, and failing apps send shockwaves across the ground. Links are
 * flight paths between rooftops with drones (packets) on them; cars drive the streets.
 */

const LOT = 12
const STREET = 12
const PAD = 3
const MAX_LIGHTS = 16

interface Lot {
  app: MApp
  x: number
  z: number
  home: boolean
  w: number
  h: number
  blast: number
  restarts: number
}

interface District {
  ns: string
  apps: MApp[]
  cols: number
  w: number
  d: number
  center: THREE.Vector3
  lots: Lot[]
}

function layout(apps: MApp[], reach: Reach) {
  const byNs = new Map<string, MApp[]>()
  for (const a of apps) byNs.set(a.ns, [...(byNs.get(a.ns) ?? []), a])
  const districts: District[] = [...byNs.keys()].sort().map((ns) => {
    const list = byNs.get(ns)!.sort((x, y) => x.name.localeCompare(y.name))
    const cols = Math.ceil(Math.sqrt(list.length))
    const rows = Math.ceil(list.length / cols)
    return { ns, apps: list, cols, w: cols * LOT + PAD * 2, d: rows * LOT + PAD * 2, center: new THREE.Vector3(), lots: [] }
  })

  // Districts on a grid of blocks; each column is as wide as its widest district, each row as deep as its deepest.
  const dcols = Math.ceil(Math.sqrt(districts.length))
  const drows = Math.ceil(districts.length / dcols)
  const colW = Array.from({ length: dcols }, (_, c) => Math.max(0, ...districts.filter((_, i) => i % dcols === c).map((d) => d.w)))
  const rowD = Array.from({ length: drows }, (_, r) => Math.max(0, ...districts.filter((_, i) => Math.floor(i / dcols) === r).map((d) => d.d)))
  const W = colW.reduce((n, x) => n + x, 0) + STREET * (dcols - 1)
  const D = rowD.reduce((n, x) => n + x, 0) + STREET * (drows - 1)
  const colX = colW.map((_, c) => -W / 2 + colW.slice(0, c).reduce((n, x) => n + x + STREET, 0))
  const rowZ = rowD.map((_, r) => -D / 2 + rowD.slice(0, r).reduce((n, x) => n + x + STREET, 0))

  for (const [i, d] of districts.entries()) {
    const c = i % dcols
    const r = Math.floor(i / dcols)
    d.center.set(colX[c] + colW[c] / 2, 0, rowZ[r] + rowD[r] / 2)
    d.lots = d.apps.map((a, k) => {
      const blast = reach.up.get(a.key)?.size ?? 0
      const pods = a.pods.length
      const home = blast === 0
      return {
        app: a,
        x: d.center.x - d.w / 2 + PAD + LOT * (k % d.cols) + LOT / 2,
        z: d.center.z - d.d / 2 + PAD + LOT * Math.floor(k / d.cols) + LOT / 2,
        home,
        w: home ? 5.5 : Math.min(8.5, 5 + pods * 0.5),
        h: home ? 3.4 : Math.min(70, (4 + blast * 3 + pods) * 1.6),
        blast,
        restarts: a.pods.reduce((n, p) => n + p.restarts, 0),
      }
    })
  }
  // Street centre lines, for the cars: between the blocks and round the edge.
  const streetsX = [-W / 2 - STREET / 2, ...colX.slice(1).map((x) => x - STREET / 2), W / 2 + STREET / 2]
  const streetsZ = [-D / 2 - STREET / 2, ...rowZ.slice(1).map((z) => z - STREET / 2), D / 2 + STREET / 2]
  return { districts, W, D, streetsX, streetsZ }
}

/** A night facade: a grid of windows, some lit; tinted by the app's health through the emissive colour. */
function windowTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  g.fillStyle = '#000'
  g.fillRect(0, 0, 128, 128)
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const lit = rand(`w${x},${y}`)
      g.fillStyle = `rgba(255,255,255,${lit < 0.25 ? 0.04 : 0.35 + lit * 0.65})`
      g.fillRect(x * 16 + 4, y * 16 + 5, 8, 7)
    }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  return t
}

export function buildCity(model: Model, reach: Reach, host: HTMLElement, glow: THREE.Texture): World {
  const group = new THREE.Group()
  const { districts, W, D, streetsX, streetsZ } = layout([...model.apps.values(), ...model.lonely.values()], reach)
  const R = Math.max(40, Math.hypot(W, D) / 2)
  const skyline = Math.max(0, ...districts.flatMap((d) => d.lots.map((l) => l.h)))
  const units = new Map<string, Unit>()
  const landmarks: Landmark[] = []
  const pickables: THREE.Object3D[] = []
  const labels: HTMLElement[] = []
  const windows = windowTexture()

  group.add(new THREE.AmbientLight(0x8890c0, 0.35))
  group.add(new THREE.HemisphereLight(0x6070ff, 0x0b0b14, 0.8))
  const moon = new THREE.DirectionalLight(0xc0c8ff, 1.1)
  moon.position.set(R, R * 2, R * 0.6)
  group.add(moon)

  // The ground and the street grid.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(R * 6, R * 6), new THREE.MeshStandardMaterial({ color: 0x06070f, roughness: 1 }))
  ground.rotation.x = -Math.PI / 2
  group.add(ground)
  const grid = new THREE.GridHelper(R * 6, Math.round((R * 6) / 6), 0x2a2f5a, 0x14172e)
  ;(grid.material as THREE.Material).transparent = true
  ;(grid.material as THREE.Material).opacity = 0.35
  grid.position.y = 0.02
  group.add(grid)

  const box = new THREE.BoxGeometry(1, 1, 1)
  box.translate(0, 0.5, 0)
  const boxEdges = new THREE.EdgesGeometry(box)
  const roofCone = new THREE.ConeGeometry(0.8, 1, 4)
  roofCone.rotateY(Math.PI / 4)
  const lightGeo = new THREE.SphereGeometry(0.32, 10, 8)
  const antennaGeo = new THREE.CylinderGeometry(0.08, 0.12, 3, 6)
  const beaconGeo = new THREE.SphereGeometry(0.42, 12, 8)
  const shockGeo = new THREE.RingGeometry(0.9, 1, 72)
  const podMats = Object.fromEntries(
    (Object.keys(HEALTH_HEX) as Health[]).map((h) => [h, new THREE.MeshBasicMaterial({ color: HEALTH_HEX[h] })]),
  ) as Record<Health, THREE.MeshBasicMaterial>
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x161a2c, roughness: 0.9 })
  const beacons: { m: THREE.MeshBasicMaterial; rate: number; phase: number }[] = []
  let lights = 0

  for (const d of districts) {
    const hex = nsHex(model, d.ns)
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(d.w, d.d), new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.08, depthWrite: false }))
    plate.rotation.x = -Math.PI / 2
    plate.position.set(d.center.x, 0.05, d.center.z)
    plate.userData = { landmark: d.ns }
    group.add(plate)
    pickables.push(plate)
    const hw = d.w / 2
    const hd = d.d / 2
    const border = new THREE.BufferGeometry().setFromPoints(
      [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, z]) => new THREE.Vector3(d.center.x + x, 0.08, d.center.z + z)),
    )
    group.add(new THREE.LineLoop(border, new THREE.LineBasicMaterial({ color: hex, transparent: true, opacity: 0.7 })))
    // A street light of the district's colour, for a pool of colour on its blocks.
    if (lights++ < MAX_LIGHTS) {
      const l = new THREE.PointLight(hex, 900, 0, 2)
      l.position.set(d.center.x, 22, d.center.z)
      group.add(l)
    }
    const pods = d.apps.reduce((n, a) => n + a.pods.length, 0)
    const homes = d.lots.filter((l) => l.home).length
    const tall = Math.max(...d.lots.map((l) => l.h + (l.home ? 2.6 : 0)))
    const lab = label(host, labels, 'g3-label sun', `${esc(d.ns)}<small>${homes} home${homes === 1 ? '' : 's'} · ${d.lots.length - homes} tower${d.lots.length - homes === 1 ? '' : 's'} · ${pods} pod${pods === 1 ? '' : 's'}</small>`)
    lab.style.setProperty('--c', cssHex(hex))
    landmarks.push({ ns: d.ns, center: d.center, extent: Math.max(hw, hd) + tall * 0.6, labelY: tall + 5, label: lab })

    for (const lot of d.lots) {
      const a = lot.app
      const hc = HEALTH_HEX[a.health]
      const pivot = new THREE.Group()
      pivot.position.set(lot.x, 0, lot.z)
      const emissive = a.scaled ? 0.25 : a.health === 'bad' ? 1.4 : 1
      const map = windows.clone()
      map.needsUpdate = true
      map.repeat.set(Math.max(1, Math.round(lot.w / 3)), Math.max(1, Math.round(lot.h / 3)))
      const facade = new THREE.MeshStandardMaterial({ color: 0x10131f, emissive: hc, emissiveMap: map, emissiveIntensity: emissive, roughness: 0.75, metalness: 0.25, transparent: true, wireframe: a.scaled })
      const body = new THREE.Mesh(box, [facade, facade, roofMat, roofMat, facade, facade])
      body.scale.set(lot.w, lot.h, lot.w)
      body.userData = { unit: a.key }
      pivot.add(body)
      pickables.push(body)
      const edgeMat = new THREE.LineBasicMaterial({ color: hc, transparent: true, opacity: 0.85 })
      const edges = new THREE.LineSegments(boxEdges, edgeMat)
      edges.scale.copy(body.scale)
      pivot.add(edges)
      const fadeMats: Unit['fadeMats'] = [{ m: facade, base: 1 }, { m: edgeMat, base: 0.85 }]

      let top = lot.h
      if (lot.home) {
        const rm = new THREE.MeshStandardMaterial({ color: 0x2a2f45, emissive: hc, emissiveIntensity: 0.12, roughness: 0.6, transparent: true, wireframe: a.scaled })
        const roof = new THREE.Mesh(roofCone, rm)
        roof.scale.set(lot.w * 0.95, 2.6, lot.w * 0.95)
        roof.position.y = lot.h + 1.3
        roof.userData = { unit: a.key }
        pivot.add(roof)
        pickables.push(roof)
        fadeMats.push({ m: rm, base: 1 })
        top = lot.h + 2.6
      }

      // Pods: lights in a ring on the roof (round the chimney of a home).
      const ringR = lot.home ? lot.w * 0.42 : lot.w * 0.3
      const ringY = lot.home ? lot.h + 0.4 : lot.h + 0.4
      const podLights = a.pods.slice(0, 16).map((p, k, all) => {
        const m = new THREE.Mesh(lightGeo, podMats[podHealth(p)])
        const ang = (k / all.length) * Math.PI * 2 + rand(a.key) * 6
        m.position.set(Math.cos(ang) * ringR, ringY, Math.sin(ang) * ringR)
        pivot.add(m)
        return m
      })

      // Restarts: an antenna with a beacon that blinks faster the more the pods restarted.
      const hide: THREE.Object3D[] = [...podLights]
      if (lot.restarts > 0) {
        const ant = new THREE.Mesh(antennaGeo, roofMat)
        ant.position.y = top + 1.5
        const bm = new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true })
        const beacon = new THREE.Mesh(beaconGeo, bm)
        beacon.position.y = top + 3.1
        pivot.add(ant, beacon)
        hide.push(ant, beacon)
        beacons.push({ m: bm, rate: 0.6 + Math.log2(lot.restarts + 1) * 0.5, phase: rand(a.key) })
      }

      const shock = shockRing(shockGeo, a)
      if (shock) {
        shock.rotation.x = -Math.PI / 2
        shock.position.y = 0.3
        pivot.add(shock)
      }

      group.add(pivot)
      units.set(a.key, {
        key: a.key,
        app: a,
        pivot,
        top: top + (lot.restarts > 0 ? 3.5 : 0.5),
        labelY: top + (lot.restarts > 0 ? 5 : 2),
        size: lot.w * 0.75,
        phase: rand(a.key) * Math.PI * 2,
        body: facade,
        emissive,
        glow: null,
        shock,
        shockFlat: true,
        fadeMats,
        hide,
        label: label(host, labels, 'g3-label planet', appLabel(a, lot.home ? '' : `<small>▲${lot.blast}</small>`)),
        fade: 1,
        focusDist: Math.max(30, lot.h * 1.5 + 22),
      })
    }
  }

  // Cars: headlights one way, tail lights the other, on every street.
  type Car = { axis: 'x' | 'z'; at: number; lane: number; dir: 1 | -1; off: number; speed: number; len: number; from: number }
  const cars: Car[] = []
  const lenX = D + STREET
  const lenZ = W + STREET
  for (const x of streetsX)
    for (let k = 0; k < 6; k++) {
      const dir = k % 2 ? 1 : -1
      cars.push({ axis: 'x', at: x, lane: dir * 1.6, dir, off: rand(`cx${x}${k}`), speed: 6 + rand(`sx${x}${k}`) * 6, len: lenX, from: -lenX / 2 })
    }
  for (const z of streetsZ)
    for (let k = 0; k < 6; k++) {
      const dir = k % 2 ? 1 : -1
      cars.push({ axis: 'z', at: z, lane: dir * 1.6, dir, off: rand(`cz${z}${k}`), speed: 6 + rand(`sz${z}${k}`) * 6, len: lenZ, from: -lenZ / 2 })
    }
  const carPos = new Float32Array(cars.length * 3)
  const carCol = new Float32Array(cars.length * 3)
  const head = new THREE.Color(0xfff1c1)
  const tail = new THREE.Color(0xff3b5c)
  cars.forEach((c, i) => carCol.set(c.dir > 0 ? [head.r, head.g, head.b] : [tail.r, tail.g, tail.b], i * 3))
  const carGeo = new THREE.BufferGeometry()
  carGeo.setAttribute('position', new THREE.BufferAttribute(carPos, 3))
  carGeo.setAttribute('color', new THREE.BufferAttribute(carCol, 3))
  const carPts = new THREE.Points(carGeo, new THREE.PointsMaterial({ size: 1.3, map: glow, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }))
  carPts.frustumCulled = false
  group.add(carPts)

  const links = buildLinks(group, model, units, glow, 1.5)
  return {
    reach,
    group,
    // Far enough back for the whole skyline.
    home: new THREE.Vector3(R * 1.15, R * 1.05 + skyline * 0.7, R * 1.55),
    lookAt: new THREE.Vector3(0, skyline * 0.3, 0),
    maxPolar: Math.PI / 2 - 0.08,
    fog: 0.2 / R,
    units,
    landmarks,
    lift: [0.35, 10],
    ...links,
    pickables,
    tick: (_dt, sim, real) => {
      for (const b of beacons) b.m.opacity = Math.sin((real * b.rate + b.phase) * Math.PI * 2) > 0.2 ? 1 : 0.08
      cars.forEach((c, i) => {
        const s = (((c.off * c.len + sim * c.speed * c.dir) % c.len) + c.len) % c.len
        const along = c.from + s
        if (c.axis === 'x') carPos.set([c.at + c.lane, 0.6, along], i * 3)
        else carPos.set([along, 0.6, c.at + c.lane], i * 3)
      })
      carGeo.attributes.position.needsUpdate = true
    },
    dispose: disposer(group, labels, [windows, ...Object.values(podMats), box, boxEdges, roofCone]),
  }
}
