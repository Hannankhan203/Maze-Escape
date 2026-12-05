import * as THREE from 'three'
import {
  HIDING_SPOT_CONFIG,
  HIDING_SPOT_TYPES,
  isValidHidingSpotType,
} from '../mechanics/hidingConfig.js'
import {
  isSharedResource,
  markSharedResource,
  registerSharedPoolClearer,
} from './sharedResources.js'

const PALETTE = {
  darkSteel: 0x28323e,
  midSteel: 0x3b4859,
  rustedIron: 0x453027,
  lockerBlue: 0x263847,
  oliveMetal: 0x2e3b34,
  copperBrass: 0x8a6537,
  ochreStripe: 0x9b7934,
  concreteDark: 0x222c3b,
  acousticDark: 0x161b22,
  heavyVinyl: 0x1b232c,
  canvasTarp: 0x2d352e,
  timberCrate: 0x4b392b,
  rubberPad: 0x14171c,
  indicatorReady: 0x2dd4bf,
  indicatorWarn: 0xf59e0b,
  indicatorDanger: 0xef4444,
}

const _hidingGeoPool = new Map()
const _hidingMatPool = new Map()

const NO_SHADOW_PART_PREFIXES = [
  'hiding-indicator',
  'pit-floor',
  'crawl-floor-mat',
  'locker-interior-liner',
  'locker-louver-top-',
  'locker-stencil-plate',
  'locker-handle',
  'locker-rail',
  'locker-top-shelf',
  'platform-foot-',
  'platform-deck-pad',
  'platform-edge-stripe',
  'platform-grab-bracket-',
  'platform-gusset-',
  'platform-wall-flange-',
  'crawl-flange-',
  'crawl-pressure-gauge',
  'crawl-flap-stripe',
  'crawl-curtain-bracket-',
  'crawl-curtain-ring-',
  'crawl-curtain-weight-',
  'machinery-fin-',
  'machinery-flywheel-spoke-',
  'machinery-panel-latch',
  'alcove-flange-',
  'alcove-grab-',
  'alcove-threshold',
  'curtain-bracket-',
  'curtain-ring-',
  'curtain-weight-',
  'hatch-rung-',
  'hatch-warning-bar',
  'hatch-wheel-latch',
]

function isNonSilhouetteShadowDetail(name) {
  if (!name) return false
  for (let i = 0; i < NO_SHADOW_PART_PREFIXES.length; i += 1) {
    if (name.startsWith(NO_SHADOW_PART_PREFIXES[i])) return true
  }
  return false
}

function getPooledBoxGeo(w, h, d) {
  const key = `box:${w.toFixed(4)}:${h.toFixed(4)}:${d.toFixed(4)}`
  let geo = _hidingGeoPool.get(key)
  if (!geo) {
    geo = markSharedResource(new THREE.BoxGeometry(w, h, d))
    _hidingGeoPool.set(key, geo)
  }
  return geo
}

function getPooledCylGeo(rTop, rBot, h, segs) {
  const key = `cyl:${rTop.toFixed(4)}:${rBot.toFixed(4)}:${h.toFixed(4)}:${segs}`
  let geo = _hidingGeoPool.get(key)
  if (!geo) {
    geo = markSharedResource(new THREE.CylinderGeometry(rTop, rBot, h, segs))
    _hidingGeoPool.set(key, geo)
  }
  return geo
}

export function disposeHidingSpotPools() {
  for (const geo of _hidingGeoPool.values()) {
    geo?.dispose?.()
  }
  _hidingGeoPool.clear()
  for (const mat of _hidingMatPool.values()) {
    mat?.dispose?.()
  }
  _hidingMatPool.clear()
}

export function getHidingSpotPoolStats() {
  return {
    geometries: _hidingGeoPool.size,
    materials: _hidingMatPool.size,
  }
}

registerSharedPoolClearer(disposeHidingSpotPools)

function createMetalMat(color, roughness = 0.72, metalness = 0.58) {
  const key = `metal:${color}:${roughness.toFixed(3)}:${metalness.toFixed(3)}`
  let mat = _hidingMatPool.get(key)
  if (!mat) {
    mat = markSharedResource(
      new THREE.MeshStandardMaterial({
        color,
        roughness,
        metalness,
        envMapIntensity: 0.45,
      })
    )
    _hidingMatPool.set(key, mat)
  }
  return mat
}

function createMatteMat(color, roughness = 0.9, metalness = 0.08) {
  const key = `matte:${color}:${roughness.toFixed(3)}:${metalness.toFixed(3)}`
  let mat = _hidingMatPool.get(key)
  if (!mat) {
    mat = markSharedResource(
      new THREE.MeshStandardMaterial({
        color,
        roughness,
        metalness,
        envMapIntensity: 0.25,
      })
    )
    _hidingMatPool.set(key, mat)
  }
  return mat
}

function createEmissiveIndicatorMat(color = PALETTE.indicatorReady, intensity = 0.85) {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: intensity,
    roughness: 0.35,
    metalness: 0.15,
  })
}

function setShadowFlags(obj, cast = true, receive = true) {
  obj.castShadow = Boolean(cast)
  obj.receiveShadow = Boolean(receive)
  return obj
}

function addBoxPart(parent, w, h, d, x, y, z, mat, { name = '', castShadow = true, receiveShadow = true, rx = 0, ry = 0, rz = 0 } = {}) {
  const geo = getPooledBoxGeo(w, h, d)
  const mesh = new THREE.Mesh(geo, mat)
  if (name) mesh.name = name
  mesh.position.set(x, y, z)
  if (rx || ry || rz) mesh.rotation.set(rx, ry, rz)
  const detailSkip = !castShadow || isNonSilhouetteShadowDetail(name)
  if (detailSkip) {
    mesh.userData.noShadowCaster = true
  }
  setShadowFlags(mesh, !detailSkip, receiveShadow)
  parent.add(mesh)
  return mesh
}

function addCylPart(parent, rTop, rBot, h, segs, x, y, z, mat, { name = '', castShadow = true, receiveShadow = true, rx = 0, ry = 0, rz = 0 } = {}) {
  const geo = getPooledCylGeo(rTop, rBot, h, segs)
  const mesh = new THREE.Mesh(geo, mat)
  if (name) mesh.name = name
  mesh.position.set(x, y, z)
  if (rx || ry || rz) mesh.rotation.set(rx, ry, rz)
  const detailSkip = !castShadow || isNonSilhouetteShadowDetail(name)
  if (detailSkip) {
    mesh.userData.noShadowCaster = true
  }
  setShadowFlags(mesh, !detailSkip, receiveShadow)
  parent.add(mesh)
  return mesh
}

function buildMetalCupboard(root, userData) {
  const bodyMat = createMetalMat(PALETTE.lockerBlue, 0.68, 0.56)
  const trimMat = createMetalMat(PALETTE.darkSteel, 0.74, 0.62)
  const interiorMat = createMatteMat(PALETTE.acousticDark, 0.94, 0.1)
  const indicatorMat = createEmissiveIndicatorMat(PALETTE.indicatorReady, 0.9)

  // Outer cabinet box (open front +Z face)
  addBoxPart(root, 1.16, 2.02, 0.06, 0, 1.01, -0.28, bodyMat, { name: 'locker-back' })
  addBoxPart(root, 0.06, 2.02, 0.56, -0.55, 1.01, -0.02, bodyMat, { name: 'locker-left' })
  addBoxPart(root, 0.06, 2.02, 0.56, 0.55, 1.01, -0.02, bodyMat, { name: 'locker-right' })
  addBoxPart(root, 1.16, 0.06, 0.6, 0, 2.02, -0.01, trimMat, { name: 'locker-roof' })
  addBoxPart(root, 1.16, 0.08, 0.6, 0, 0.04, -0.01, trimMat, { name: 'locker-plinth' })
  addBoxPart(root, 1.02, 1.88, 0.04, 0, 0.99, -0.24, interiorMat, { name: 'locker-interior-liner', castShadow: false })

  // Internal coat bar & shelf
  addBoxPart(root, 1.02, 0.04, 0.44, 0, 1.72, -0.04, trimMat, { name: 'locker-top-shelf' })
  addCylPart(root, 0.018, 0.018, 0.98, 8, 0, 1.62, -0.05, trimMat, {
    name: 'locker-rail',
    rz: Math.PI / 2,
  })

  // Hinged louvered steel door with dedicated per-instance materials (never pooled)
  // so third-person cutaway ONLY fades this cupboard's front door and never affects
  // cabinet walls, shelf, plinth, or any other cupboard/hiding spot instances.
  const doorBodyMat = new THREE.MeshStandardMaterial({
    color: PALETTE.lockerBlue,
    roughness: 0.68,
    metalness: 0.56,
    envMapIntensity: 0.45,
  })
  const doorTrimMat = new THREE.MeshStandardMaterial({
    color: PALETTE.darkSteel,
    roughness: 0.74,
    metalness: 0.62,
    envMapIntensity: 0.45,
  })
  const doorLatchMat = new THREE.MeshStandardMaterial({
    color: PALETTE.ochreStripe,
    roughness: 0.52,
    metalness: 0.65,
    envMapIntensity: 0.45,
  })

  const doorPivot = new THREE.Group()
  doorPivot.name = 'locker-door-pivot'
  doorPivot.position.set(-0.52, 1.01, 0.27)
  root.add(doorPivot)

  // Frame the door leaf around a genuine open horizontal louver viewing slit at
  // crouched first-person eye height (world Y = 1.23..1.45, doorPivot local Y = 0.22..0.44)
  // so first-person players genuinely peek out between the slats into the corridor.
  const doorCutawayMeshes = []
  doorCutawayMeshes.push(
    addBoxPart(doorPivot, 1.04, 1.16, 0.045, 0.52, -0.36, 0, doorBodyMat, {
      name: 'locker-door-leaf',
    })
  )
  doorCutawayMeshes.push(
    addBoxPart(doorPivot, 1.04, 0.5, 0.045, 0.52, 0.69, 0, doorBodyMat, {
      name: 'locker-door-leaf-upper',
    })
  )
  doorCutawayMeshes.push(
    addBoxPart(doorPivot, 0.24, 0.22, 0.045, 0.12, 0.33, 0, doorBodyMat, {
      name: 'locker-door-stile-left',
    })
  )
  doorCutawayMeshes.push(
    addBoxPart(doorPivot, 0.24, 0.22, 0.045, 0.92, 0.33, 0, doorBodyMat, {
      name: 'locker-door-stile-right',
    })
  )
  // Upper stencil plate mounted above the louver eye-slit band
  doorCutawayMeshes.push(
    addBoxPart(doorPivot, 0.28, 0.12, 0.015, 0.52, 0.56, 0.028, doorLatchMat, {
      name: 'locker-stencil-plate',
    })
  )
  // Physical angled horizontal louver slats across the eye-level opening (real sightline gaps)
  for (let i = 0; i < 3; i += 1) {
    doorCutawayMeshes.push(
      addBoxPart(doorPivot, 0.56, 0.014, 0.036, 0.52, 0.265 + i * 0.068, 0.004, doorTrimMat, {
        name: `locker-louver-top-${i}`,
        rx: 0.32,
      })
    )
  }
  // Upper decorative ventilation louver slats above stencil plate
  doorCutawayMeshes.push(
    addBoxPart(doorPivot, 0.52, 0.026, 0.02, 0.52, 0.74, 0.024, doorTrimMat, {
      name: 'locker-louver-top-3',
      rx: 0.35,
    })
  )
  doorCutawayMeshes.push(
    addBoxPart(doorPivot, 0.045, 0.24, 0.05, 0.94, 0.02, 0.035, doorLatchMat, {
      name: 'locker-handle',
    })
  )
  const indicatorMesh = addBoxPart(doorPivot, 0.05, 0.05, 0.02, 0.94, 0.2, 0.03, indicatorMat, {
    name: 'hiding-indicator',
    castShadow: false,
  })

  userData.doorPivot = doorPivot
  userData.doorCutawayMaterials = [doorBodyMat, doorTrimMat, doorLatchMat]
  userData.doorCutawayMeshes = doorCutawayMeshes
  userData.doorCutawayOpacity = 1
  userData.indicatorMesh = indicatorMesh
  userData.indicatorMat = indicatorMat
  userData.materials = [
    bodyMat,
    trimMat,
    interiorMat,
    doorBodyMat,
    doorTrimMat,
    doorLatchMat,
    indicatorMat,
  ]
}

function buildElevatedPlatform(root, userData) {
  const frameMat = createMetalMat(PALETTE.darkSteel, 0.72, 0.65)
  const deckMat = createMetalMat(PALETTE.midSteel, 0.68, 0.52)
  const railMat = createMetalMat(PALETTE.ochreStripe, 0.6, 0.45)
  const rubberMat = createMatteMat(PALETTE.rubberPad, 0.92, 0.05)
  const indicatorMat = createEmissiveIndicatorMat(PALETTE.indicatorReady, 0.85)

  // Elevated deck height: 1.84m steel deck center -> 1.88m top pad surface
  const deckY = 1.84

  // Rear wall-anchored heavy structural columns + floor base plates + wall flanges (NO ladder)
  const rearColumnX = [-0.72, 0.72]
  for (let i = 0; i < rearColumnX.length; i += 1) {
    const lx = rearColumnX[i]
    const sideSuffix = i === 0 ? 'l' : 'r'
    addBoxPart(root, 0.1, deckY, 0.1, lx, deckY * 0.5, -0.44, frameMat, {
      name: `platform-leg-${i}`,
    })
    addBoxPart(root, 0.2, 0.035, 0.2, lx, 0.0175, -0.44, frameMat, {
      name: `platform-foot-${i}`,
    })
    addBoxPart(root, 0.16, 0.16, 0.04, lx, 1.12, -0.48, frameMat, {
      name: `platform-wall-flange-${sideSuffix}`,
    })
    // Diagonal cantilevered knee-brace from rear column up to front perimeter beam
    addBoxPart(root, 0.075, 1.32, 0.075, lx, 1.24, -0.03, frameMat, {
      name: `platform-brace-${sideSuffix}`,
      rx: 0.66,
    })
    // Heavy steel reinforcement gusset at rear cantilever junction
    addBoxPart(root, 0.05, 0.28, 0.28, lx, deckY - 0.18, -0.32, frameMat, {
      name: `platform-gusset-${sideSuffix}`,
    })
  }

  // Center wall-mount cantilever rib for torsional rigidity
  addBoxPart(root, 0.08, 0.56, 0.08, 0, deckY - 0.32, -0.45, frameMat, {
    name: 'platform-wall-spine',
  })
  addBoxPart(root, 0.06, 0.92, 0.06, 0, deckY - 0.24, -0.14, frameMat, {
    name: 'platform-center-strut',
    rx: 1.12,
  })

  // Structural perimeter I-beams
  addBoxPart(root, 1.56, 0.1, 0.09, 0, deckY - 0.05, -0.44, frameMat, {
    name: 'platform-beam-back',
  })
  addBoxPart(root, 1.56, 0.1, 0.09, 0, deckY - 0.05, 0.44, frameMat, {
    name: 'platform-beam-front',
  })
  addBoxPart(root, 0.09, 0.1, 0.94, -0.72, deckY - 0.05, 0, frameMat, {
    name: 'platform-beam-left',
  })
  addBoxPart(root, 0.09, 0.1, 0.94, 0.72, deckY - 0.05, 0, frameMat, {
    name: 'platform-beam-right',
  })

  // Main elevated steel deck + non-slip top pad + high-visibility front bullnose lip
  addBoxPart(root, 1.58, 0.07, 0.98, 0, deckY, 0, deckMat, { name: 'platform-deck' })
  addBoxPart(root, 1.36, 0.015, 0.78, 0, deckY + 0.0375, -0.03, rubberMat, {
    name: 'platform-deck-pad',
  })
  addBoxPart(root, 1.58, 0.055, 0.035, 0, deckY + 0.015, 0.49, railMat, {
    name: 'platform-edge-stripe',
  })

  // Climbable front horizontal hand-grip bar + side mounting brackets at y = 1.86m, z = 0.505m
  addCylPart(root, 0.022, 0.022, 1.12, 12, 0, 1.86, 0.505, railMat, {
    name: 'platform-grab-bar',
    rz: Math.PI / 2,
  })
  addBoxPart(root, 0.045, 0.055, 0.06, -0.56, 1.86, 0.49, frameMat, {
    name: 'platform-grab-bracket-l',
  })
  addBoxPart(root, 0.045, 0.055, 0.06, 0.56, 1.86, 0.49, frameMat, {
    name: 'platform-grab-bracket-r',
  })

  // Low perimeter concealment coaming baffles & compact top guardrails (fits cleanly under 3.0m ceiling)
  addBoxPart(root, 1.54, 0.04, 0.04, 0, deckY + 0.44, -0.46, railMat, {
    name: 'platform-rail-back',
  })
  addBoxPart(root, 0.035, 0.24, 0.88, -0.74, deckY + 0.16, -0.02, deckMat, {
    name: 'platform-baffle-left',
  })
  addBoxPart(root, 0.035, 0.24, 0.88, 0.74, deckY + 0.16, -0.02, deckMat, {
    name: 'platform-baffle-right',
  })
  addBoxPart(root, 0.04, 0.04, 0.92, -0.74, deckY + 0.44, 0, railMat, {
    name: 'platform-rail-left',
  })
  addBoxPart(root, 0.04, 0.04, 0.92, 0.74, deckY + 0.44, 0, railMat, {
    name: 'platform-rail-right',
  })
  addBoxPart(root, 0.05, 0.46, 0.05, -0.74, deckY + 0.23, 0.44, frameMat, {
    name: 'platform-post-fl',
  })
  addBoxPart(root, 0.05, 0.46, 0.05, 0.74, deckY + 0.23, 0.44, frameMat, {
    name: 'platform-post-fr',
  })
  addBoxPart(root, 0.05, 0.46, 0.05, -0.74, deckY + 0.23, -0.46, frameMat, {
    name: 'platform-post-bl',
  })
  addBoxPart(root, 0.05, 0.46, 0.05, 0.74, deckY + 0.23, -0.46, frameMat, {
    name: 'platform-post-br',
  })

  const indicatorMesh = addBoxPart(root, 0.08, 0.05, 0.04, -0.64, deckY - 0.05, 0.49, indicatorMat, {
    name: 'hiding-indicator',
    castShadow: false,
  })

  userData.platformDeckY = 1.88
  userData.grabEdgeLocal = { x: 0, y: 1.86, z: 0.505 }
  userData.indicatorMesh = indicatorMesh
  userData.indicatorMat = indicatorMat
  userData.materials = [frameMat, deckMat, railMat, rubberMat, indicatorMat]
}

function buildPipeCrawlspace(root, userData) {
  const pipeMat = createMetalMat(PALETTE.rustedIron, 0.74, 0.58)
  const shroudMat = createMetalMat(PALETTE.darkSteel, 0.7, 0.62)
  const railMat = createMetalMat(PALETTE.midSteel, 0.64, 0.66)
  const brassMat = createMetalMat(PALETTE.copperBrass, 0.48, 0.78)
  const padMat = createMatteMat(PALETTE.rubberPad, 0.95, 0.04)
  const indicatorMat = createEmissiveIndicatorMat(PALETTE.indicatorReady, 0.85)

  // Dedicated per-instance curtain panel materials so third-person interior cutaway
  // opacity never mutates pooled materials on other hiding spots.
  const curtainVinylMat = new THREE.MeshStandardMaterial({
    color: PALETTE.heavyVinyl,
    roughness: 0.86,
    metalness: 0.12,
    envMapIntensity: 0.25,
  })
  const curtainCanvasMat = new THREE.MeshStandardMaterial({
    color: PALETTE.canvasTarp,
    roughness: 0.9,
    metalness: 0.08,
    envMapIntensity: 0.22,
  })

  // Left & right support stanchion frames leaving hollow under-pipe crawl bay (clear width 1.34m)
  addBoxPart(root, 0.14, 1.48, 0.76, -0.74, 0.74, -0.02, shroudMat, { name: 'crawl-frame-left' })
  addBoxPart(root, 0.14, 1.48, 0.76, 0.74, 0.74, -0.02, shroudMat, { name: 'crawl-frame-right' })
  addBoxPart(root, 1.62, 0.16, 0.82, 0, 1.42, -0.02, shroudMat, { name: 'crawl-hood-header' })
  addBoxPart(root, 1.28, 0.016, 0.7, 0, 0.008, 0.0, padMat, { name: 'crawl-floor-mat', castShadow: false })

  // Clustered overhead industrial conduits + flanges (lowest pipe underside y = 1.13m, flange y = 1.1014m)
  const pipeOffsets = [
    { y: 1.56, z: -0.2, r: 0.12 },
    { y: 1.58, z: 0.08, r: 0.14 },
    { y: 1.24, z: -0.26, r: 0.11 },
    { y: 1.82, z: -0.14, r: 0.09 },
  ]
  for (let i = 0; i < pipeOffsets.length; i += 1) {
    const p = pipeOffsets[i]
    addCylPart(root, p.r, p.r, 1.64, 12, 0, p.y, p.z, pipeMat, {
      name: `crawl-pipe-${i}`,
      rz: Math.PI / 2,
    })
    addCylPart(root, p.r * 1.26, p.r * 1.26, 0.06, 12, -0.52, p.y, p.z, shroudMat, {
      name: `crawl-flange-l-${i}`,
      rz: Math.PI / 2,
    })
    addCylPart(root, p.r * 1.26, p.r * 1.26, 0.06, 12, 0.52, p.y, p.z, shroudMat, {
      name: `crawl-flange-r-${i}`,
      rz: Math.PI / 2,
    })
  }

  // Brass valve wheel & gauge
  addCylPart(root, 0.09, 0.09, 0.04, 12, -0.45, 1.66, 0.24, brassMat, {
    name: 'crawl-pressure-gauge',
    rx: Math.PI / 2,
  })

  // Overhead steel curtain track rail & mounting brackets bolted to front stanchion corners
  addBoxPart(root, 0.06, 0.05, 0.08, -0.66, 1.335, 0.365, railMat, {
    name: 'crawl-curtain-bracket-l',
  })
  addBoxPart(root, 0.06, 0.05, 0.08, 0.66, 1.335, 0.365, railMat, {
    name: 'crawl-curtain-bracket-r',
  })
  addCylPart(root, 0.018, 0.018, 1.36, 10, 0, 1.335, 0.375, railMat, {
    name: 'crawl-curtain-rail',
    rz: Math.PI / 2,
  })

  // Full-width, full-drop heavy industrial curtain (y = 1.335m down to y = 0.0325m)
  // Built as 6 overlapping articulated strip panels under `crawl-flap-pivot` so the player's
  // hand physically sweeps panels aside while crawling underneath, then returns to cover legs.
  const flapPivot = new THREE.Group()
  flapPivot.name = 'crawl-flap-pivot'
  flapPivot.position.set(0, 1.335, 0.375)
  root.add(flapPivot)

  const stripCenters = [-0.555, -0.335, -0.112, 0.112, 0.335, 0.555]
  const stripWidth = 0.186
  const stripHeight = 1.27
  const crawlCurtainStrips = []
  const curtainCutawayMeshes = []

  for (let i = 0; i < stripCenters.length; i += 1) {
    const sx = stripCenters[i]
    const zStagger = i % 2 === 0 ? 0.008 : -0.008
    const sideSign = i < 3 ? -1 : 1
    // Inner strips deflect strongly on sweep; outer strips follow smoothly in cascade
    const distFromCenterIndex = sideSign < 0 ? 2 - i : i - 3
    const sweepWeight =
      distFromCenterIndex === 0 ? 1.0 : distFromCenterIndex === 1 ? 0.78 : 0.48

    const stripPivot = new THREE.Group()
    stripPivot.name = `crawl-curtain-strip-${i}`
    stripPivot.position.set(sx, 0, zStagger)
    stripPivot.userData = {
      baseX: sx,
      index: i,
      sideSign,
      sweepWeight,
    }
    flapPivot.add(stripPivot)

    addCylPart(stripPivot, 0.028, 0.028, 0.03, 8, 0, 0, 0, brassMat, {
      name: `crawl-curtain-ring-${i}`,
      rz: Math.PI / 2,
    })

    const panelMesh = addBoxPart(
      stripPivot,
      stripWidth,
      stripHeight,
      0.022,
      0,
      -stripHeight * 0.5 - 0.01,
      0,
      i % 2 === 0 ? curtainVinylMat : curtainCanvasMat,
      { name: `crawl-curtain-panel-${i}` }
    )
    curtainCutawayMeshes.push(panelMesh)

    const stripeMesh = addBoxPart(
      stripPivot,
      stripWidth * 0.94,
      0.045,
      0.028,
      0,
      -1.225,
      0,
      brassMat,
      { name: i === 2 ? 'crawl-flap-stripe' : `crawl-flap-stripe-${i}` }
    )
    curtainCutawayMeshes.push(stripeMesh)

    const weightMesh = addBoxPart(
      stripPivot,
      stripWidth * 0.96,
      0.055,
      0.03,
      0,
      -1.275,
      0,
      shroudMat,
      { name: `crawl-curtain-weight-${i}` }
    )
    curtainCutawayMeshes.push(weightMesh)

    crawlCurtainStrips.push(stripPivot)
  }

  const indicatorMesh = addBoxPart(root, 0.07, 0.05, 0.04, 0.62, 1.38, 0.38, indicatorMat, {
    name: 'hiding-indicator',
    castShadow: false,
  })

  userData.doorPivot = flapPivot
  userData.crawlCurtainStrips = crawlCurtainStrips
  userData.curtainCutawayMaterials = [curtainVinylMat, curtainCanvasMat]
  userData.curtainCutawayMeshes = curtainCutawayMeshes
  userData.curtainCutawayOpacity = 1
  userData.indicatorMesh = indicatorMesh
  userData.indicatorMat = indicatorMat
  userData.materials = [
    pipeMat,
    shroudMat,
    railMat,
    brassMat,
    padMat,
    curtainVinylMat,
    curtainCanvasMat,
    indicatorMat,
  ]
}

function buildMachineryHiding(root, userData) {
  const skidMat = createMetalMat(PALETTE.darkSteel, 0.78, 0.65)
  const housingMat = createMetalMat(PALETTE.oliveMetal, 0.66, 0.45)
  const copperMat = createMetalMat(PALETTE.copperBrass, 0.44, 0.8)
  const baffleMat = createMatteMat(PALETTE.acousticDark, 0.9, 0.14)
  const indicatorMat = createEmissiveIndicatorMat(PALETTE.indicatorReady, 0.85)

  // Dedicated per-instance non-pooled materials for the hinged door + latch + louvers
  // so third-person cutaway opacity isolates strictly to this unit's door without
  // leaking onto static housing walls, the turbine, or any other machinery bay.
  const doorPlateMat = new THREE.MeshStandardMaterial({
    color: PALETTE.oliveMetal,
    roughness: 0.66,
    metalness: 0.45,
  })
  const doorFrameMat = new THREE.MeshStandardMaterial({
    color: PALETTE.darkSteel,
    roughness: 0.74,
    metalness: 0.62,
  })
  const doorLatchMat = new THREE.MeshStandardMaterial({
    color: PALETTE.copperBrass,
    roughness: 0.42,
    metalness: 0.82,
  })

  // Heavy bolted base skid (bay floor surface at y = 0.12m)
  addBoxPart(root, 1.58, 0.12, 0.9, 0, 0.06, -0.02, skidMat, { name: 'machinery-skid' })

  // Main compressor turbine cylinder cleanly isolated on the left half (X: [-0.71, -0.03])
  addCylPart(root, 0.33, 0.33, 0.68, 16, -0.37, 0.76, -0.06, housingMat, {
    name: 'machinery-turbine-core',
    rz: Math.PI / 2,
  })
  // Cooling fin ribs (strictly left of bulkhead x = -0.04)
  for (let i = 0; i < 4; i += 1) {
    addBoxPart(root, 0.035, 0.74, 0.72, -0.6 + i * 0.16, 0.76, -0.06, skidMat, {
      name: `machinery-fin-${i}`,
    })
  }
  addBoxPart(root, 0.42, 0.56, 0.5, -0.44, 1.32, -0.14, skidMat, { name: 'machinery-hopper' })

  // Rotating flywheel at left end
  const flywheelPivot = new THREE.Group()
  flywheelPivot.name = 'machinery-flywheel-pivot'
  flywheelPivot.position.set(-0.74, 0.76, -0.06)
  root.add(flywheelPivot)
  addCylPart(flywheelPivot, 0.28, 0.28, 0.06, 16, 0, 0, 0, copperMat, {
    name: 'machinery-flywheel-rim',
    rz: Math.PI / 2,
  })
  addBoxPart(flywheelPivot, 0.08, 0.48, 0.05, 0, 0, 0, skidMat, { name: 'machinery-flywheel-spoke-a' })
  addBoxPart(flywheelPivot, 0.08, 0.05, 0.48, 0, 0, 0, skidMat, { name: 'machinery-flywheel-spoke-b' })

  // Fully walled & baffled recessed maintenance bay (inner cavity X:[0.02, 0.72], Y:[0.12, 1.72], Z:[-0.40, 0.36])
  addBoxPart(root, 0.06, 1.64, 0.84, -0.01, 0.94, -0.04, baffleMat, { name: 'machinery-bay-left' })
  addBoxPart(root, 0.82, 1.66, 0.06, 0.35, 0.94, -0.43, baffleMat, { name: 'machinery-bay-back' })
  addBoxPart(root, 0.07, 1.66, 0.84, 0.755, 0.94, -0.04, housingMat, { name: 'machinery-bay-side' })
  addBoxPart(root, 0.86, 0.08, 0.88, 0.35, 1.76, -0.04, skidMat, { name: 'machinery-bay-roof' })

  // Front structural doorframe (lintel, sill, left strike jamb, right hinge jamb)
  addBoxPart(root, 0.78, 0.14, 0.06, 0.36, 1.65, 0.37, skidMat, { name: 'machinery-door-lintel' })
  addBoxPart(root, 0.78, 0.04, 0.05, 0.36, 0.14, 0.37, skidMat, { name: 'machinery-door-sill' })
  addBoxPart(root, 0.05, 1.52, 0.06, 0.025, 0.89, 0.37, skidMat, { name: 'machinery-jamb-left' })
  addBoxPart(root, 0.04, 1.52, 0.06, 0.71, 0.89, 0.37, skidMat, { name: 'machinery-jamb-right' })

  // Hinged front heavy steel inspection door (pivot on right jamb at x=0.70, y=0.87, z=0.38)
  const panelPivot = new THREE.Group()
  panelPivot.name = 'machinery-panel-pivot'
  panelPivot.position.set(0.7, 0.87, 0.38)
  root.add(panelPivot)

  const doorCutawayMeshes = []
  // Lower main steel door leaf (worldY: 0.15..1.22 -> localY: -0.72..+0.35)
  doorCutawayMeshes.push(
    addBoxPart(panelPivot, 0.66, 1.07, 0.04, -0.33, -0.185, 0, doorPlateMat, {
      name: 'machinery-door-panel',
    })
  )
  // Upper steel header leaf (worldY: 1.31..1.59 -> localY: +0.44..+0.72)
  doorCutawayMeshes.push(
    addBoxPart(panelPivot, 0.66, 0.28, 0.04, -0.33, 0.58, 0, doorPlateMat, {
      name: 'machinery-door-upper-panel',
    })
  )
  // Flanking stiles framing the horizontal armored louver viewport (worldY: 1.22..1.31)
  doorCutawayMeshes.push(
    addBoxPart(panelPivot, 0.07, 0.09, 0.04, -0.625, 0.395, 0, doorPlateMat, {
      name: 'machinery-door-stile-left',
    }),
    addBoxPart(panelPivot, 0.07, 0.09, 0.04, -0.035, 0.395, 0, doorPlateMat, {
      name: 'machinery-door-stile-right',
    })
  )
  // Angled louver rim slats framing clear horizontal eye slot at worldY = 1.265m (localY = +0.395)
  doorCutawayMeshes.push(
    addBoxPart(panelPivot, 0.52, 0.012, 0.032, -0.33, 0.356, 0, doorFrameMat, {
      name: 'machinery-door-louver-bottom',
      rx: -0.28,
    }),
    addBoxPart(panelPivot, 0.52, 0.012, 0.032, -0.33, 0.434, 0, doorFrameMat, {
      name: 'machinery-door-louver-top',
      rx: -0.28,
    })
  )
  // Hinge knuckles along right edge
  doorCutawayMeshes.push(
    addCylPart(panelPivot, 0.016, 0.016, 0.1, 8, 0, 0.46, 0.01, doorFrameMat, {
      name: 'machinery-door-hinge-top',
    }),
    addCylPart(panelPivot, 0.016, 0.016, 0.1, 8, 0, -0.46, 0.01, doorFrameMat, {
      name: 'machinery-door-hinge-bottom',
    })
  )

  // Exterior cam-latch handle pivot (world when closed: x = +0.12, y = 0.93, z = +0.405)
  const latchPivot = new THREE.Group()
  latchPivot.name = 'machinery-latch-pivot'
  latchPivot.position.set(-0.58, 0.06, 0.025)
  panelPivot.add(latchPivot)
  doorCutawayMeshes.push(
    addBoxPart(latchPivot, 0.045, 0.07, 0.02, 0, 0, -0.005, doorFrameMat, {
      name: 'machinery-latch-escutcheon',
    }),
    addBoxPart(latchPivot, 0.16, 0.032, 0.03, 0.07, 0, 0.015, doorLatchMat, {
      name: 'machinery-panel-latch',
    })
  )

  // Interior emergency grab D-handle on inside face of door
  doorCutawayMeshes.push(
    addBoxPart(panelPivot, 0.035, 0.16, 0.03, -0.56, 0.06, -0.032, doorLatchMat, {
      name: 'machinery-door-interior-handle',
    })
  )

  const indicatorMesh = addBoxPart(root, 0.06, 0.06, 0.03, -0.04, 1.56, 0.39, indicatorMat, {
    name: 'hiding-indicator',
    castShadow: false,
  })

  userData.flywheelPivot = flywheelPivot
  userData.doorPivot = panelPivot
  userData.latchPivot = latchPivot
  userData.doorCutawayMaterials = [doorPlateMat, doorFrameMat, doorLatchMat]
  userData.doorCutawayMeshes = doorCutawayMeshes
  userData.doorCutawayOpacity = 1
  userData.indicatorMesh = indicatorMesh
  userData.indicatorMat = indicatorMat
  userData.materials = [
    skidMat,
    housingMat,
    copperMat,
    baffleMat,
    indicatorMat,
    doorPlateMat,
    doorFrameMat,
    doorLatchMat,
  ]
}

function buildWallAlcove(root, userData) {
  const concreteMat = createMatteMat(PALETTE.concreteDark, 0.92, 0.08)
  const beamMat = createMetalMat(PALETTE.darkSteel, 0.72, 0.62)
  const padMat = createMatteMat(PALETTE.acousticDark, 0.95, 0.05)
  const grabMat = createMetalMat(PALETTE.copperBrass, 0.48, 0.7)
  const indicatorMat = createEmissiveIndicatorMat(PALETTE.indicatorReady, 0.8)

  // Deep steel & concrete shadow portal surround with extended back recess (Z: -0.32)
  addBoxPart(root, 1.36, 2.26, 0.06, 0, 1.13, -0.32, padMat, { name: 'alcove-back-padding' })
  addBoxPart(root, 0.16, 2.3, 0.58, -0.66, 1.15, -0.11, concreteMat, { name: 'alcove-left-pillar' })
  addBoxPart(root, 0.16, 2.3, 0.58, 0.66, 1.15, -0.11, concreteMat, { name: 'alcove-right-pillar' })
  addBoxPart(root, 1.48, 0.22, 0.62, 0, 2.26, -0.04, beamMat, { name: 'alcove-lintel' })
  addBoxPart(root, 1.24, 0.04, 0.56, 0, 0.02, -0.04, beamMat, { name: 'alcove-threshold' })

  // Internal side steel I-flanges & grab handles extending deeper into recess
  addBoxPart(root, 0.05, 2.08, 0.48, -0.56, 1.1, -0.06, beamMat, { name: 'alcove-flange-l' })
  addBoxPart(root, 0.05, 2.08, 0.48, 0.56, 1.1, -0.06, beamMat, { name: 'alcove-flange-r' })
  addCylPart(root, 0.02, 0.02, 0.72, 8, -0.48, 1.15, 0.02, grabMat, { name: 'alcove-grab-l' })
  addCylPart(root, 0.02, 0.02, 0.72, 8, 0.48, 1.15, 0.02, grabMat, { name: 'alcove-grab-r' })

  // Hooded overhead bulkhead light housing
  addBoxPart(root, 0.36, 0.1, 0.18, 0, 2.11, 0.14, beamMat, { name: 'alcove-hood' })
  const indicatorMesh = addBoxPart(root, 0.24, 0.04, 0.08, 0, 2.07, 0.14, indicatorMat, {
    name: 'hiding-indicator',
    castShadow: false,
  })

  userData.indicatorMesh = indicatorMesh
  userData.indicatorMat = indicatorMat
  userData.materials = [concreteMat, beamMat, padMat, grabMat, indicatorMat]
}

function buildHeavyIndustrialCurtains(root, userData) {
  const railMat = createMetalMat(PALETTE.midSteel, 0.65, 0.68)
  const grommetMat = createMetalMat(PALETTE.copperBrass, 0.45, 0.75)
  const weightMat = createMetalMat(PALETTE.darkSteel, 0.75, 0.6)
  const indicatorMat = createEmissiveIndicatorMat(PALETTE.indicatorReady, 0.82)

  // Dedicated per-instance curtain strip materials so third-person cutaway opacity
  // never mutates pooled materials or Pipe Crawlspace curtains.
  const vinylMat = new THREE.MeshStandardMaterial({
    color: PALETTE.heavyVinyl,
    roughness: 0.86,
    metalness: 0.12,
    envMapIntensity: 0.25,
  })
  const vinylAltMat = new THREE.MeshStandardMaterial({
    color: PALETTE.acousticDark,
    roughness: 0.9,
    metalness: 0.1,
    envMapIntensity: 0.25,
  })

  // Overhead tubular gantry rail + end posts
  addBoxPart(root, 0.08, 2.26, 0.08, -0.76, 1.13, 0.12, railMat, { name: 'curtain-post-l' })
  addBoxPart(root, 0.08, 2.26, 0.08, 0.76, 1.13, 0.12, railMat, { name: 'curtain-post-r' })
  addBoxPart(root, 0.06, 0.06, 0.44, -0.76, 2.24, -0.06, railMat, { name: 'curtain-bracket-l' })
  addBoxPart(root, 0.06, 0.06, 0.44, 0.76, 2.24, -0.06, railMat, { name: 'curtain-bracket-r' })
  addCylPart(root, 0.032, 0.032, 1.62, 10, 0, 2.24, 0.18, railMat, {
    name: 'curtain-track-rod',
    rz: Math.PI / 2,
  })

  // 6 suspended weighted strip curtains along track (0.24m center spacing, 0.20m strip width)
  const stripCount = 6
  const stripSpan = 1.44
  const stripWidth = 0.2
  const curtainStrips = []
  const curtainCutawayMeshes = []
  for (let i = 0; i < stripCount; i += 1) {
    const sx = -stripSpan * 0.5 + (i + 0.5) * (stripSpan / stripCount)
    const sideSign = i < stripCount / 2 ? -1 : 1
    const distFromCenterIndex = sideSign < 0 ? 2 - i : i - 3
    const sweepWeight =
      distFromCenterIndex === 0 ? 1.0 : distFromCenterIndex === 1 ? 0.72 : 0.44
    const stripPivot = new THREE.Group()
    stripPivot.name = `curtain-strip-${i}`
    stripPivot.position.set(sx, 2.22, 0.18 + (i % 2 === 0 ? 0.012 : -0.012))
    stripPivot.userData = {
      baseX: sx,
      index: i,
      sideSign,
      sweepWeight,
    }
    root.add(stripPivot)

    addCylPart(stripPivot, 0.042, 0.042, 0.04, 8, 0, 0, 0, grommetMat, {
      name: `curtain-ring-${i}`,
      rz: Math.PI / 2,
    })
    const panelMesh = addBoxPart(
      stripPivot,
      stripWidth,
      2.06,
      0.024,
      0,
      -1.06,
      0,
      i % 2 === 0 ? vinylMat : vinylAltMat,
      { name: `curtain-panel-${i}` }
    )
    curtainCutawayMeshes.push(panelMesh)

    const weightMesh = addBoxPart(
      stripPivot,
      stripWidth * 0.96,
      0.05,
      0.032,
      0,
      -2.07,
      0,
      weightMat,
      {
        name: `curtain-weight-${i}`,
      }
    )
    curtainCutawayMeshes.push(weightMesh)
    curtainStrips.push(stripPivot)
  }

  const indicatorMesh = addBoxPart(root, 0.06, 0.06, 0.06, -0.76, 1.95, 0.18, indicatorMat, {
    name: 'hiding-indicator',
    castShadow: false,
  })

  userData.curtainStrips = curtainStrips
  userData.curtainCutawayMaterials = [vinylMat, vinylAltMat]
  userData.curtainCutawayMeshes = curtainCutawayMeshes
  userData.curtainCutawayOpacity = 1
  userData.indicatorMesh = indicatorMesh
  userData.indicatorMat = indicatorMat
  userData.materials = [railMat, grommetMat, vinylMat, vinylAltMat, weightMat, indicatorMat]
}

function buildFloorHatch(root, userData) {
  const coamingMat = createMetalMat(PALETTE.darkSteel, 0.72, 0.65)
  const lidMat = new THREE.MeshStandardMaterial({
    color: PALETTE.midSteel,
    roughness: 0.64,
    metalness: 0.6,
    envMapIntensity: 0.45,
  })
  const stripeMat = new THREE.MeshStandardMaterial({
    color: PALETTE.ochreStripe,
    roughness: 0.58,
    metalness: 0.42,
    envMapIntensity: 0.45,
  })
  const pitMat = createMatteMat(PALETTE.concreteDark, 0.94, 0.08)
  const ladderMat = createMetalMat(PALETTE.copperBrass, 0.55, 0.68)
  const wheelLatchMat = new THREE.MeshStandardMaterial({
    color: PALETTE.copperBrass,
    roughness: 0.55,
    metalness: 0.68,
    envMapIntensity: 0.45,
  })
  const indicatorMat = createEmissiveIndicatorMat(PALETTE.indicatorReady, 0.85)

  // Raised steel coaming collar frame around cut-out pit (1.12m inner opening)
  addBoxPart(root, 1.28, 0.12, 0.09, 0, 0.06, -0.59, coamingMat, { name: 'hatch-collar-back' })
  addBoxPart(root, 1.28, 0.12, 0.09, 0, 0.06, 0.59, coamingMat, { name: 'hatch-collar-front' })
  addBoxPart(root, 0.09, 0.12, 1.12, -0.59, 0.06, 0, coamingMat, { name: 'hatch-collar-left' })
  addBoxPart(root, 0.09, 0.12, 1.12, 0.59, 0.06, 0, coamingMat, { name: 'hatch-collar-right' })

  // Recessed maintenance pit shaft walls & sub-floor (-1.28m deep)
  addBoxPart(root, 1.14, 1.28, 0.06, 0, -0.64, -0.56, pitMat, { name: 'pit-wall-back' })
  addBoxPart(root, 1.14, 1.28, 0.06, 0, -0.64, 0.56, pitMat, { name: 'pit-wall-front' })
  addBoxPart(root, 0.06, 1.28, 1.12, -0.56, -0.64, 0, pitMat, { name: 'pit-wall-left' })
  addBoxPart(root, 0.06, 1.28, 1.12, 0.56, -0.64, 0, pitMat, { name: 'pit-wall-right' })
  addBoxPart(root, 1.18, 0.08, 1.18, 0, -1.28, 0, pitMat, { name: 'pit-floor', castShadow: false })

  // Sub-floor vertical descent ladder mounted inside the front pit wall (+0.46m)
  const ladderGroup = new THREE.Group()
  ladderGroup.name = 'hatch-ladder'
  ladderGroup.position.set(0, 0, 0.46)
  root.add(ladderGroup)
  addBoxPart(ladderGroup, 0.04, 1.22, 0.04, -0.19, -0.61, 0, coamingMat, { name: 'hatch-rail-l' })
  addBoxPart(ladderGroup, 0.04, 1.22, 0.04, 0.19, -0.61, 0, coamingMat, { name: 'hatch-rail-r' })
  for (let i = 0; i < 4; i += 1) {
    addCylPart(ladderGroup, 0.016, 0.016, 0.38, 8, 0, -0.22 - i * 0.28, 0, ladderMat, {
      name: `hatch-rung-${i}`,
      rz: Math.PI / 2,
    })
  }

  // Hinged diamond-plate hatch lid with wheel handle
  const hatchLidPivot = new THREE.Group()
  hatchLidPivot.name = 'hatch-lid-pivot'
  hatchLidPivot.position.set(0, 0.12, -0.55)
  root.add(hatchLidPivot)
  const lidPlateMesh = addBoxPart(hatchLidPivot, 1.14, 0.045, 1.14, 0, 0.022, 0.55, lidMat, { name: 'hatch-lid-plate' })
  const warningBarMesh = addBoxPart(hatchLidPivot, 1.06, 0.015, 0.08, 0, 0.05, 1.04, stripeMat, { name: 'hatch-warning-bar' })
  const wheelLatchMesh = addCylPart(hatchLidPivot, 0.12, 0.12, 0.03, 12, 0, 0.07, 0.72, wheelLatchMat, { name: 'hatch-wheel-latch' })

  const indicatorMesh = addBoxPart(root, 0.09, 0.04, 0.04, 0.45, 0.1, 0.62, indicatorMat, {
    name: 'hiding-indicator',
    castShadow: false,
  })

  userData.hatchLidPivot = hatchLidPivot
  userData.ladderGroup = ladderGroup
  userData.wheelLatchMesh = wheelLatchMesh
  userData.indicatorMesh = indicatorMesh
  userData.indicatorMat = indicatorMat
  userData.doorCutawayMaterials = [lidMat, stripeMat, wheelLatchMat]
  userData.doorCutawayMeshes = [lidPlateMesh, warningBarMesh, wheelLatchMesh]
  userData.doorCutawayOpacity = 1
  userData.materials = [coamingMat, lidMat, stripeMat, pitMat, ladderMat, wheelLatchMat, indicatorMat]
}

function buildStorageShelves(root, userData) {
  const frameMat = createMetalMat(PALETTE.darkSteel, 0.74, 0.62)
  const shelfMat = createMetalMat(PALETTE.midSteel, 0.76, 0.5)
  const crateMat = createMatteMat(PALETTE.timberCrate, 0.9, 0.05)
  const drumMat = createMetalMat(PALETTE.rustedIron, 0.78, 0.48)
  const tarpMat = new THREE.MeshStandardMaterial({
    color: PALETTE.canvasTarp,
    roughness: 0.92,
    metalness: 0.06,
  })
  const indicatorMat = createEmissiveIndicatorMat(PALETTE.indicatorReady, 0.85)

  // 4 slotted angle uprights (height 2.16m)
  const xs = [-0.76, 0.76]
  const zs = [-0.34, 0.34]
  for (let xi = 0; xi < xs.length; xi += 1) {
    for (let zi = 0; zi < zs.length; zi += 1) {
      addBoxPart(root, 0.06, 2.16, 0.06, xs[xi], 1.08, zs[zi], frameMat, {
        name: `shelf-post-${xi}-${zi}`,
      })
    }
  }

  // Shelf decks (keeping lower bay hollow for crouched hiding pocket)
  addBoxPart(root, 1.56, 0.05, 0.72, 0, 1.38, 0, shelfMat, { name: 'shelf-deck-mid' })
  addBoxPart(root, 1.56, 0.05, 0.72, 0, 2.08, 0, shelfMat, { name: 'shelf-deck-top' })

  // Crates and drums on middle & top shelves + left/right flanking floor cargo
  addBoxPart(root, 0.44, 0.44, 0.44, -0.44, 1.625, -0.02, crateMat, { name: 'shelf-crate-mid-l' })
  addBoxPart(root, 0.38, 0.34, 0.38, 0.48, 1.575, 0.02, crateMat, { name: 'shelf-crate-mid-r', ry: 0.14 })
  addCylPart(root, 0.14, 0.14, 0.52, 12, -0.62, 0.26, 0.10, drumMat, { name: 'shelf-drum-floor-l' })
  addBoxPart(root, 0.36, 0.42, 0.38, 0.62, 0.21, 0.08, crateMat, { name: 'shelf-crate-floor-r' })
  addBoxPart(root, 0.52, 0.32, 0.42, 0.08, 2.265, -0.04, crateMat, { name: 'shelf-crate-top' })

  // Suspended tarpaulin drop flap covering the front crouch bay
  const tarpPivot = new THREE.Group()
  tarpPivot.name = 'shelf-tarp-pivot'
  tarpPivot.position.set(0, 1.36, 0.38)
  root.add(tarpPivot)
  const tarpMesh = addBoxPart(tarpPivot, 0.96, 1.06, 0.025, 0, -0.53, 0, tarpMat, {
    name: 'shelf-tarp-flap',
  })

  const indicatorMesh = addBoxPart(root, 0.06, 0.05, 0.04, -0.76, 1.24, 0.36, indicatorMat, {
    name: 'hiding-indicator',
    castShadow: false,
  })

  userData.doorPivot = tarpPivot
  userData.indicatorMesh = indicatorMesh
  userData.indicatorMat = indicatorMat
  userData.doorCutawayMaterials = [tarpMat]
  userData.doorCutawayMeshes = [tarpMesh]
  userData.doorCutawayOpacity = 1
  userData.materials = [frameMat, shelfMat, crateMat, drumMat, tarpMat, indicatorMat]
}

const BUILDERS = {
  [HIDING_SPOT_TYPES.METAL_CUPBOARD]: buildMetalCupboard,
  [HIDING_SPOT_TYPES.ELEVATED_PLATFORM]: buildElevatedPlatform,
  [HIDING_SPOT_TYPES.PIPE_CRAWLSPACE]: buildPipeCrawlspace,
  [HIDING_SPOT_TYPES.MACHINERY_HIDING]: buildMachineryHiding,
  [HIDING_SPOT_TYPES.WALL_ALCOVE]: buildWallAlcove,
  [HIDING_SPOT_TYPES.HEAVY_INDUSTRIAL_CURTAINS]: buildHeavyIndustrialCurtains,
  [HIDING_SPOT_TYPES.FLOOR_HATCH]: buildFloorHatch,
  [HIDING_SPOT_TYPES.STORAGE_SHELVES]: buildStorageShelves,
}

/**
 * Builds an industrial 3D composite Group for one of the 8 hiding spot types.
 */
export function buildHidingSpotMesh(spec = {}, options = {}) {
  const type = spec?.type
  if (!isValidHidingSpotType(type)) {
    throw new Error(`Unsupported hiding spot type: ${type}`)
  }

  const root = new THREE.Group()
  root.name = `hiding-spot-${spec.id || type}`
  root.position.set(
    Number.isFinite(spec.x) ? spec.x : 0,
    Number.isFinite(spec.y) ? spec.y : 0,
    Number.isFinite(spec.z) ? spec.z : 0
  )
  root.rotation.y = Number.isFinite(spec.wallYaw) ? spec.wallYaw : 0

  const cfg = HIDING_SPOT_CONFIG[type]
  const userData = {
    hidingSpotId: spec.id || null,
    hidingSpotType: type,
    label: cfg.label,
    wallYaw: root.rotation.y,
    halfWidth: cfg.placement.halfWidth,
    halfDepth: (cfg.placement.halfDepthBack + cfg.placement.halfDepthFront) * 0.5,
    enclosure: cfg.enclosure,
    materials: [],
    doorPivot: null,
    hatchLidPivot: null,
    flywheelPivot: null,
    curtainStrips: null,
    indicatorMesh: null,
    indicatorMat: null,
  }

  BUILDERS[type](root, userData)
  root.userData = userData

  if (options?.qualityPreset) {
    syncHidingSpotQuality(root, options.qualityPreset)
  }

  return root
}

/**
 * Animates per-type mechanical doors, curtains, hatch lids, flywheels, and
 * indicator lights based on runtime hiding state.
 */
export function updateHidingSpotVisualState(
  root,
  {
    openProgress = 0,
    latchProgress = 0,
    occupied = false,
    warning = false,
    compromised = false,
    swayPhase = 0,
    swayAmp = 0,
    flywheelAngle = 0,
    reducedMotion = false,
    doorCutawayOpacity = 1,
    curtainSweepRight = null,
    curtainSweepLeft = null,
    curtainForwardPush = null,
    curtainPendulum = 0,
    curtainCutawayOpacity = 1,
  } = {}
) {
  if (!root?.userData) return
  const ud = root.userData
  const type = ud.hidingSpotType

  if (ud.doorPivot) {
    if (type === HIDING_SPOT_TYPES.METAL_CUPBOARD) {
      ud.doorPivot.rotation.y = -openProgress * 1.48
    } else if (type === HIDING_SPOT_TYPES.PIPE_CRAWLSPACE) {
      const pendulumAngle = Number.isFinite(curtainPendulum) ? curtainPendulum : 0
      const forwardPush = Number.isFinite(curtainForwardPush)
        ? curtainForwardPush
        : openProgress
      // Allow subtle outward/inward pendulum swing on the top curtain rail pivot
      ud.doorPivot.rotation.x =
        -Math.max(-0.22, Math.min(0.65, forwardPush * 0.42 + pendulumAngle))
    } else if (type === HIDING_SPOT_TYPES.MACHINERY_HIDING) {
      ud.doorPivot.rotation.y = openProgress * 1.64
      if (ud.latchPivot) {
        const clampedLatch = Math.max(0, Math.min(1, Number(latchProgress) || 0))
        ud.latchPivot.rotation.z = -clampedLatch * 0.92
      }
    } else if (type === HIDING_SPOT_TYPES.STORAGE_SHELVES) {
      ud.doorPivot.rotation.x = -openProgress * 1.44
    }
  }

  if (ud.hatchLidPivot) {
    const hatchOpen = Number.isFinite(openProgress) ? openProgress : 0
    ud.hatchLidPivot.rotation.x = hatchOpen > 0 ? -hatchOpen * Math.PI * 0.54 : 0
  }

  if (
    type === HIDING_SPOT_TYPES.PIPE_CRAWLSPACE &&
    Array.isArray(ud.crawlCurtainStrips)
  ) {
    const scale = reducedMotion ? 0.25 : 1.0
    const rightSweep = Number.isFinite(curtainSweepRight)
      ? Math.max(-0.2, Math.min(1.2, curtainSweepRight))
      : openProgress
    const leftSweep = Number.isFinite(curtainSweepLeft)
      ? Math.max(-0.2, Math.min(1.2, curtainSweepLeft))
      : openProgress * 0.72
    const forwardPush = Number.isFinite(curtainForwardPush)
      ? Math.max(-0.25, Math.min(1.2, curtainForwardPush))
      : openProgress
    const pendulumAngle = Number.isFinite(curtainPendulum) ? curtainPendulum : 0

    for (let i = 0; i < ud.crawlCurtainStrips.length; i += 1) {
      const strip = ud.crawlCurtainStrips[i]
      const sideSign = strip.userData?.sideSign || 1
      const sweepWeight = strip.userData?.sweepWeight || 0.75
      const sideSweep = sideSign > 0 ? rightSweep : leftSweep
      const draft =
        (swayAmp * 0.22 + (occupied ? 0.012 : 0.008)) *
        scale *
        Math.sin(swayPhase + i * 0.9)
      // Heavy industrial strips flare outward laterally and lift forward when swept aside,
      // then drop vertically down to the floor with subtle damped pendulum settle.
      strip.rotation.z =
        sideSign * sideSweep * sweepWeight * 0.56 + draft * 0.35
      strip.rotation.x =
        -forwardPush * sweepWeight * 0.24 -
        pendulumAngle * (0.45 + 0.35 * sweepWeight) +
        draft * (i % 2 === 0 ? 0.4 : -0.3)
    }

    if (Array.isArray(ud.curtainCutawayMaterials)) {
      const clampedOpacity = Number.isFinite(curtainCutawayOpacity)
        ? Math.max(0.18, Math.min(1, curtainCutawayOpacity))
        : 1
      const nextTransparent = clampedOpacity < 0.995
      ud.curtainCutawayOpacity = clampedOpacity
      for (let i = 0; i < ud.curtainCutawayMaterials.length; i += 1) {
        const mat = ud.curtainCutawayMaterials[i]
        if (!mat) continue
        const transparencyChanged = mat.transparent !== nextTransparent
        mat.transparent = nextTransparent
        mat.opacity = nextTransparent ? clampedOpacity : 1
        mat.depthWrite = !nextTransparent
        if (transparencyChanged) {
          mat.needsUpdate = true
        }
      }
      if (Array.isArray(ud.curtainCutawayMeshes)) {
        const qualityAllowCast = ud._qualityAllowCast !== false
        for (let i = 0; i < ud.curtainCutawayMeshes.length; i += 1) {
          const mesh = ud.curtainCutawayMeshes[i]
          if (!mesh) continue
          mesh.renderOrder = nextTransparent ? 2 : 0
          if (!mesh.userData?.noShadowCaster) {
            mesh.castShadow = qualityAllowCast && !nextTransparent
          }
        }
      }
    }
  }

  if (
    (type === HIDING_SPOT_TYPES.METAL_CUPBOARD ||
      type === HIDING_SPOT_TYPES.MACHINERY_HIDING ||
      type === HIDING_SPOT_TYPES.FLOOR_HATCH ||
      type === HIDING_SPOT_TYPES.STORAGE_SHELVES) &&
    Array.isArray(ud.doorCutawayMaterials)
  ) {
    const clampedOpacity = Number.isFinite(doorCutawayOpacity)
      ? Math.max(0.18, Math.min(1, doorCutawayOpacity))
      : 1
    const nextTransparent = clampedOpacity < 0.995
    ud.doorCutawayOpacity = clampedOpacity
    for (let i = 0; i < ud.doorCutawayMaterials.length; i += 1) {
      const mat = ud.doorCutawayMaterials[i]
      if (!mat) continue
      const transparencyChanged = mat.transparent !== nextTransparent
      mat.transparent = nextTransparent
      mat.opacity = nextTransparent ? clampedOpacity : 1
      mat.depthWrite = !nextTransparent
      if (transparencyChanged) {
        mat.needsUpdate = true
      }
    }
    if (Array.isArray(ud.doorCutawayMeshes)) {
      const qualityAllowCast = ud._qualityAllowCast !== false
      for (let i = 0; i < ud.doorCutawayMeshes.length; i += 1) {
        const mesh = ud.doorCutawayMeshes[i]
        if (!mesh) continue
        mesh.renderOrder = nextTransparent ? 2 : 0
        if (!mesh.userData?.noShadowCaster) {
          mesh.castShadow = qualityAllowCast && !nextTransparent
        }
      }
    }
  }

  if (ud.flywheelPivot) {
    ud.flywheelPivot.rotation.x = reducedMotion ? 0 : flywheelAngle
  }

  if (Array.isArray(ud.curtainStrips)) {
    const scale = reducedMotion ? 0.25 : 1.0
    const rightSweep = Number.isFinite(curtainSweepRight)
      ? Math.max(-0.2, Math.min(1.2, curtainSweepRight))
      : openProgress
    const leftSweep = Number.isFinite(curtainSweepLeft)
      ? Math.max(-0.2, Math.min(1.2, curtainSweepLeft))
      : openProgress
    const forwardPush = Number.isFinite(curtainForwardPush)
      ? Math.max(-0.25, Math.min(1.2, curtainForwardPush))
      : openProgress * 0.35
    const pendulumAngle = Number.isFinite(curtainPendulum) ? curtainPendulum : 0

    for (let i = 0; i < ud.curtainStrips.length; i += 1) {
      const strip = ud.curtainStrips[i]
      const baseX = Number.isFinite(strip.userData?.baseX)
        ? strip.userData.baseX
        : strip.position.x
      const sideSign = strip.userData?.sideSign || 1
      const sweepWeight = strip.userData?.sweepWeight || 0.75
      const sideSweep = sideSign > 0 ? rightSweep : leftSweep
      const draft =
        (swayAmp * 0.24 + (occupied ? 0.012 : 0.008)) *
        scale *
        Math.sin(swayPhase + i * 0.85)
      strip.position.x = baseX + sideSign * sideSweep * sweepWeight * 0.1
      strip.rotation.z =
        sideSign * sideSweep * sweepWeight * 0.286 + draft * 0.35
      strip.rotation.x =
        -forwardPush * sweepWeight * 0.22 -
        pendulumAngle * (0.45 + 0.35 * sweepWeight) +
        draft * (i % 2 === 0 ? 0.35 : -0.25)
    }

    if (Array.isArray(ud.curtainCutawayMaterials)) {
      const clampedOpacity = Number.isFinite(curtainCutawayOpacity)
        ? Math.max(0.18, Math.min(1, curtainCutawayOpacity))
        : 1
      const nextTransparent = clampedOpacity < 0.995
      ud.curtainCutawayOpacity = clampedOpacity
      for (let i = 0; i < ud.curtainCutawayMaterials.length; i += 1) {
        const mat = ud.curtainCutawayMaterials[i]
        if (!mat) continue
        const transparencyChanged = mat.transparent !== nextTransparent
        mat.transparent = nextTransparent
        mat.opacity = nextTransparent ? clampedOpacity : 1
        mat.depthWrite = !nextTransparent
        if (transparencyChanged) {
          mat.needsUpdate = true
        }
      }
      if (Array.isArray(ud.curtainCutawayMeshes)) {
        const qualityAllowCast = ud._qualityAllowCast !== false
        for (let i = 0; i < ud.curtainCutawayMeshes.length; i += 1) {
          const mesh = ud.curtainCutawayMeshes[i]
          if (!mesh) continue
          mesh.renderOrder = nextTransparent ? 2 : 0
          if (!mesh.userData?.noShadowCaster) {
            mesh.castShadow = qualityAllowCast && !nextTransparent
          }
        }
      }
    }
  }

  if (ud.indicatorMat) {
    const targetHex = compromised
      ? PALETTE.indicatorDanger
      : warning
        ? PALETTE.indicatorWarn
        : PALETTE.indicatorReady
    const targetIntensity = compromised ? 1.35 : warning ? 1.15 : occupied ? 0.45 : 0.85
    if (ud._lastIndicatorHex !== targetHex) {
      ud.indicatorMat.color?.setHex(targetHex)
      ud.indicatorMat.emissive?.setHex(targetHex)
      ud._lastIndicatorHex = targetHex
    }
    if (ud._lastIndicatorIntensity !== targetIntensity) {
      ud.indicatorMat.emissiveIntensity = targetIntensity
      ud._lastIndicatorIntensity = targetIntensity
    }
  }
}

export function syncHidingSpotQuality(root, qualityPreset = 'high') {
  if (!root) return false
  const allowCast = qualityPreset !== 'performance'
  const ud = root.userData || {}
  ud._qualityAllowCast = allowCast
  const isDoorCutawayTranslucent =
    Number.isFinite(ud.doorCutawayOpacity) && ud.doorCutawayOpacity < 0.995
  const isCurtainCutawayTranslucent =
    Number.isFinite(ud.curtainCutawayOpacity) && ud.curtainCutawayOpacity < 0.995
  const cutawayMeshes = Array.isArray(ud.doorCutawayMeshes)
    ? ud.doorCutawayMeshes
    : null
  const curtainMeshes = Array.isArray(ud.curtainCutawayMeshes)
    ? ud.curtainCutawayMeshes
    : null
  root.traverse?.((node) => {
    if (node.isMesh && node.name !== 'hiding-indicator') {
      const suppressedByCutaway =
        (isDoorCutawayTranslucent && cutawayMeshes && cutawayMeshes.includes(node)) ||
        (isCurtainCutawayTranslucent && curtainMeshes && curtainMeshes.includes(node))
      node.castShadow =
        allowCast &&
        !suppressedByCutaway &&
        !node.userData?.noShadowCaster &&
        node.name !== 'pit-floor' &&
        node.name !== 'crawl-floor-mat'
    }
  })
  return true
}

export function disposeHidingSpotMesh(root) {
  if (!root) return false
  const disposedGeos = new Set()
  const disposedMats = new Set()

  root.traverse?.((node) => {
    if (
      node.geometry &&
      !isSharedResource(node.geometry) &&
      !disposedGeos.has(node.geometry)
    ) {
      disposedGeos.add(node.geometry)
      node.geometry.dispose?.()
    }
    if (node.material) {
      const mats = Array.isArray(node.material) ? node.material : [node.material]
      for (let i = 0; i < mats.length; i += 1) {
        const m = mats[i]
        if (m && !isSharedResource(m) && !disposedMats.has(m)) {
          disposedMats.add(m)
          m.dispose?.()
        }
      }
    }
  })

  if (root.parent) {
    root.parent.remove(root)
  }
  root.clear?.()
  return true
}
