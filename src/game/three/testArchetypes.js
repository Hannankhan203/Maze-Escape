// Verification suite for Wraith, Phantom, and Revenant enemy archetype configurations
import {
  ENEMY_ARCHETYPES,
  ENEMY_TYPES,
  getEnemyArchetypeConfig,
  placeEnemies,
} from '../generation/enemyPlacement.js'
import { CELL_TYPES } from '../generation/mazeConfig.js'
import { generateMaze } from '../generation/mazeGenerator.js'
import { findShortestPath } from '../generation/pathfinder.js'
import { isCellWalkable } from '../world/gridCollision.js'
import { gridToWorld } from '../world/worldCoords.js'
import { buildEnemy, disposeEnemy, updateEnemyVisualState } from './buildEnemy.js'
import { ENEMY_STATES, EnemyAgent } from './EnemyAgent.js'
import { EnemyManager } from './EnemyManager.js'
import { HorrorAudioEngine } from './HorrorAudioEngine.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`)
  }
}

function createMockAudioContext() {
  function makeParam(initial = 0) {
    return {
      value: initial,
      setValueAtTime(v) {
        this.value = v
      },
      setTargetAtTime(v) {
        this.value = v
      },
      linearRampToValueAtTime(v) {
        this.value = v
      },
      exponentialRampToValueAtTime(v) {
        this.value = v
      },
    }
  }
  function makeNode(extra = {}) {
    return {
      connect() {},
      disconnect() {},
      ...extra,
    }
  }
  const ctx = {
    state: 'running',
    currentTime: 1.0,
    sampleRate: 44100,
    destination: makeNode(),
    listener: {
      positionX: makeParam(0),
      positionY: makeParam(0),
      positionZ: makeParam(0),
      forwardX: makeParam(0),
      forwardY: makeParam(0),
      forwardZ: makeParam(-1),
      upX: makeParam(0),
      upY: makeParam(1),
      upZ: makeParam(0),
    },
    async resume() {},
    async close() {},
    createGain: () => makeNode({ gain: makeParam(1) }),
    createDynamicsCompressor: () =>
      makeNode({
        threshold: makeParam(-14),
        knee: makeParam(18),
        ratio: makeParam(6),
      }),
    createBiquadFilter: () =>
      makeNode({ type: 'lowpass', frequency: makeParam(1000), Q: makeParam(1) }),
    createPanner: () =>
      makeNode({
        panningModel: 'HRTF',
        distanceModel: 'linear',
        refDistance: 1.8,
        maxDistance: 22,
        rolloffFactor: 0,
        positionX: makeParam(0),
        positionY: makeParam(0),
        positionZ: makeParam(0),
      }),
    createOscillator: () =>
      makeNode({
        type: 'sine',
        frequency: makeParam(220),
        start() {},
        stop() {},
        onended: null,
      }),
    createBuffer: (ch, len, sr) => ({
      duration: len / sr,
      getChannelData: () => new Float32Array(len),
    }),
    createBufferSource: () =>
      makeNode({
        buffer: null,
        loop: false,
        start() {},
        stop() {},
        onended: null,
      }),
  }
  return ctx
}

function createHeadlessEngine(config = {}) {
  const mockCanvasHost = {
    appendChild: () => {},
    removeChild: () => {},
    clientWidth: 640,
    clientHeight: 480,
  }
  const mockRenderer = {
    domElement: { style: {} },
    outputColorSpace: null,
    toneMapping: null,
    toneMappingExposure: 1,
    setPixelRatio: () => {},
    setSize: () => {},
    render: () => {},
    dispose: () => {},
    getContext: () => null,
  }
  return new MazeSceneEngine(mockCanvasHost, {
    createRenderer: () => mockRenderer,
    ...config,
  })
}

console.log('--- RUNNING ENEMY ARCHETYPE UNIT TESTS ---')

// Open corridor & room test maze
const arenaMaze = {
  width: 9,
  height: 9,
  rows: 9,
  cols: 9,
  seed: 7711,
  difficulty: 'medium',
  start: { row: 1, col: 1 },
  exit: { row: 7, col: 7 },
  grid: [
    [1, 1, 1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 0, 0, 1],
    [1, 0, 1, 1, 0, 1, 1, 0, 1],
    [1, 0, 0, 0, 0, 0, 0, 0, 1],
    [1, 0, 1, 0, 1, 0, 1, 0, 1],
    [1, 0, 0, 0, 0, 0, 0, 0, 1],
    [1, 0, 1, 1, 0, 1, 1, 0, 1],
    [1, 0, 0, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1, 1, 1],
  ],
}

// 1. Archetype Configuration & Override Support
console.log('Test 1: Archetype Configuration & Custom Overrides')
const wraithCfg = getEnemyArchetypeConfig(ENEMY_TYPES.WRAITH)
const phantomCfg = getEnemyArchetypeConfig(ENEMY_TYPES.PHANTOM)
const revenantCfg = getEnemyArchetypeConfig(ENEMY_TYPES.REVENANT)

assert(
  wraithCfg.chaseSpeed > phantomCfg.chaseSpeed &&
    phantomCfg.chaseSpeed > revenantCfg.chaseSpeed,
  'Wraith is fastest chaser and Revenant is slowest'
)
assert(
  revenantCfg.attackDamage > wraithCfg.attackDamage &&
    wraithCfg.attackDamage > phantomCfg.attackDamage,
  'Revenant deals highest attack damage'
)
assert(
  revenantCfg.attackRange > phantomCfg.attackRange &&
    revenantCfg.attackRange > wraithCfg.attackRange,
  'Revenant has greatest attack range'
)
assert(
  revenantCfg.attackCooldown > wraithCfg.attackCooldown &&
    wraithCfg.attackCooldown > phantomCfg.attackCooldown,
  'Attack cooldowns differ logically by archetype'
)
assert(
  phantomCfg.hearingSprintRange > wraithCfg.hearingSprintRange &&
    phantomCfg.hearingWalkRange > wraithCfg.hearingWalkRange,
  'Phantom has highest hearing range'
)

const customRevenant = new EnemyAgent('revenant-custom', {
  maze: arenaMaze,
  type: ENEMY_TYPES.REVENANT,
  spawnCell: { row: 7, col: 7 },
  config: { attackDamage: 55, chaseSpeed: 4.1 },
})
assert(customRevenant.getType() === ENEMY_TYPES.REVENANT, 'getType() returns revenant')
assert(customRevenant.config.attackDamage === 55, 'Custom config overrides archetype damage')
assert(customRevenant.config.attackRange === ENEMY_ARCHETYPES.revenant.attackRange, 'Unspecified archetype defaults remain intact')
customRevenant.dispose()
console.log('✓ Archetype configuration and overrides verified')

// 2. Distinct Procedural 3D Appearances & Visual State Updates
console.log('Test 2: Distinct Procedural 3D Models & Disposal')
const wraithMesh = buildEnemy({ id: 'vis-s', type: ENEMY_TYPES.WRAITH, maze: arenaMaze, spawnCell: { row: 1, col: 3 } })
const phantomMesh = buildEnemy({ id: 'vis-h', type: ENEMY_TYPES.PHANTOM, maze: arenaMaze, spawnCell: { row: 1, col: 5 } })
const revenantMesh = buildEnemy({ id: 'vis-b', type: ENEMY_TYPES.REVENANT, maze: arenaMaze, spawnCell: { row: 1, col: 7 } })

assert(wraithMesh.userData.enemyType === 'wraith', 'Wraith mesh tagged')
assert(phantomMesh.userData.enemyType === 'phantom', 'Phantom mesh tagged')
assert(revenantMesh.userData.enemyType === 'revenant', 'Revenant mesh tagged')

const scaleS = wraithMesh.userData.rig.scaleGroup.scale.y
const scaleH = phantomMesh.userData.rig.scaleGroup.scale.y
const scaleB = revenantMesh.userData.rig.scaleGroup.scale.y
assert(scaleB > scaleS && scaleS > scaleH, `Distinct physical scale silhouette (Revenant ${scaleB} > Wraith ${scaleS} > Phantom ${scaleH})`)

assert(
  wraithMesh.userData.typePalette.sensorNormal !== phantomMesh.userData.typePalette.sensorNormal &&
    phantomMesh.userData.typePalette.sensorNormal !== revenantMesh.userData.typePalette.sensorNormal,
  'Each archetype uses a distinct ocular color palette'
)

const countChildNames = (group, prefix) => {
  let count = 0
  group.traverse((obj) => {
    if (obj.name && obj.name.startsWith(prefix)) count += 1
  })
  return count
}
assert(countChildNames(phantomMesh, 'maze-enemy-acoustic-ear-') === 0, 'Phantom omits old mechanical acoustic ear horns')
assert(countChildNames(phantomMesh, 'maze-enemy-phantom-head') === 1, 'Phantom has sculpted decayed humanoid head')
assert(countChildNames(phantomMesh, 'maze-enemy-phantom-hand-') === 2, 'Phantom has dual damaged bony hands')
assert(countChildNames(phantomMesh, 'maze-enemy-phantom-sleeve-') === 2, 'Phantom wears tattered coat sleeves instead of armor')
assert(countChildNames(revenantMesh, 'maze-enemy-pauldron-') === 0, 'Revenant omits old robotic shoulder pauldrons')
assert(countChildNames(revenantMesh, 'maze-enemy-reactor-') === 0, 'Revenant omits old dorsal exhaust reactors')
assert(countChildNames(revenantMesh, 'maze-enemy-revenant-head') === 1, 'Revenant has dark near-featureless apparition head')
assert(Boolean(revenantMesh.getObjectByName('maze-enemy-revenant-shroud')), 'Revenant has translucent tattered shadow shroud')
assert(countChildNames(revenantMesh, 'maze-enemy-revenant-hand-') === 2, 'Revenant has dual sharp long-fingered shadow hands')
assert(countChildNames(revenantMesh, 'maze-enemy-revenant-particles-') === 2, 'Revenant has drifting spectral particle clouds')
assert(countChildNames(wraithMesh, 'maze-enemy-wraith-head') === 1, 'Wraith has sculpted humanoid head')
assert(countChildNames(wraithMesh, 'maze-enemy-wraith-claw-hand-') === 2, 'Wraith has dual clawed hands')
assert(countChildNames(wraithMesh, 'maze-enemy-wraith-mist-') === 3, 'Wraith dissolves into lower supernatural mist')
assert(countChildNames(wraithMesh, 'maze-enemy-spine-') === 0, 'Wraith has no robotic dorsal spines')

updateEnemyVisualState(phantomMesh, ENEMY_STATES.CHASE)
assert(
  phantomMesh.userData.rig.sensorMesh.material.color.getHex() === phantomMesh.userData.typePalette.sensorChase,
  'updateEnemyVisualState adapts to archetype palette'
)

disposeEnemy(wraithMesh)
disposeEnemy(phantomMesh)
disposeEnemy(revenantMesh)
console.log('✓ Distinct 3D models, silhouettes, and clean disposal verified')

// 3. Revenant vs Wraith Combat Range, Damage & Attack Animation Differences
console.log('Test 3: Revenant Long-Range High-Damage Attack & Distinct Animation')
const revenantAgent = new EnemyAgent('revenant-combat', {
  maze: arenaMaze,
  type: ENEMY_TYPES.REVENANT,
  spawnCell: { row: 3, col: 3 },
})
const wraithAgent = new EnemyAgent('wraith-combat', {
  maze: arenaMaze,
  type: ENEMY_TYPES.WRAITH,
  spawnCell: { row: 3, col: 3 },
})

const originWorld = revenantAgent.getPosition()
// Place player 1.75m away — inside Revenant attackRange (2.05m) but outside Wraith attackRange (1.35m)
const midRangePlayerPos = { x: originWorld.x + 1.75, y: 0, z: originWorld.z }
const midRangeCtx = {
  playerWorldPos: midRangePlayerPos,
  playerGridCell: { row: 3, col: 4 },
  playerMotion: { moved: false, isSprinting: false, actualSpeed: 0 },
}

// Orient both toward +X (yaw = -PI/2)
revenantAgent.yaw = -Math.PI / 2
wraithAgent.yaw = -Math.PI / 2

revenantAgent.update(0.05, midRangeCtx)
wraithAgent.update(0.05, midRangeCtx)

assert(revenantAgent.getState() === ENEMY_STATES.ATTACK, 'Revenant initiates attack from 1.75m range')
assert(wraithAgent.getState() !== ENEMY_STATES.ATTACK, 'Wraith does NOT attack from 1.75m outside its 1.35m range')

// Advance Revenant through strike delay to confirm 40 HP damage and symmetric overhead slam pose
let revenantHits = []
for (let i = 0; i < 12; i += 1) {
  const res = revenantAgent.update(0.05, midRangeCtx)
  if (res?.attackHit) revenantHits.push(res.attackHit)
}
assert(revenantHits.length === 1, 'Revenant produces exactly one attack hit per swing')
assert(revenantHits[0].damage === 40, `Revenant deals 40 damage (got ${revenantHits[0].damage})`)
assert(revenantHits[0].enemyType === ENEMY_TYPES.REVENANT, 'Attack hit tags enemyType as revenant')

// Test Revenant symmetric double-arm windup animation vs Phantom alternating cross-slash
const phantomAnim = new EnemyAgent('phantom-anim', { maze: arenaMaze, type: ENEMY_TYPES.PHANTOM, spawnCell: { row: 3, col: 3 } })
revenantAgent.resetAttackState()
revenantAgent.state = ENEMY_STATES.ATTACK
revenantAgent.attackTimer = 0
revenantAgent._animateAttack(0.35)
const bRig = revenantAgent.mesh.userData.rig
assert(
  Math.abs(bRig.leftArmPivot.rotation.x - bRig.rightArmPivot.rotation.x) < 1e-4 &&
    bRig.leftArmPivot.rotation.x > 1.0,
  'Revenant raises both arms symmetrically in overhead slam windup'
)

phantomAnim.state = ENEMY_STATES.ATTACK
phantomAnim._animateAttack(0.2)
const hRig = phantomAnim.mesh.userData.rig
assert(
  hRig.leftArmPivot.rotation.x < 0 && hRig.rightArmPivot.rotation.x < 0,
  'Phantom draws arms back cleanly in cross-slash windup'
)
phantomAnim._animateAttack(0.48)
assert(
  hRig.leftArmPivot.rotation.x > 0.4 &&
    hRig.rightArmPivot.rotation.x > 0.4 &&
    hRig.leftArmPivot.rotation.z * hRig.rightArmPivot.rotation.z < 0,
  'Phantom drives both arms forward in opposing twin-claw cross-slash strike'
)

revenantAgent.dispose()
wraithAgent.dispose()
phantomAnim.dispose()
console.log('✓ Revenant combat range/damage and archetype attack animations verified')

// 4. Phantom Acoustic Investigation & Search Intelligence
console.log('Test 4: Phantom Hearing & Search Behavior')
const phantom = new EnemyAgent('phantom-scout', {
  maze: arenaMaze,
  type: ENEMY_TYPES.PHANTOM,
  spawnCell: { row: 1, col: 1 },
  patrolRoute: [{ row: 3, col: 1 }, { row: 5, col: 1 }],
})
const revenantDeaf = new EnemyAgent('revenant-scout', {
  maze: arenaMaze,
  type: ENEMY_TYPES.REVENANT,
  spawnCell: { row: 1, col: 1 },
  patrolRoute: [{ row: 3, col: 1 }, { row: 5, col: 1 }],
})

// Walk noise at ~6.4m away: within Phantom walk hearing (7.8m) but outside Revenant (3.5m) and Wraith (4.5m)
const hStartPos = phantom.getPosition()
const distantWalkPos = { x: hStartPos.x + 6.4, y: 0, z: hStartPos.z }
const walkNoiseCtx = {
  playerWorldPos: distantWalkPos,
  playerGridCell: { row: 1, col: 4 },
  playerMotion: { moved: true, isSprinting: false, actualSpeed: 5.5 },
}

phantom.yaw = Math.PI / 2 // Facing away (-X) so vision is not used
revenantDeaf.yaw = Math.PI / 2

phantom.update(0.05, walkNoiseCtx)
revenantDeaf.update(0.05, walkNoiseCtx)

assert(
  phantom.getState() === ENEMY_STATES.INVESTIGATE,
  `Phantom hears distant walking footsteps and investigates (state: ${phantom.getState()})`
)
assert(
  revenantDeaf.getState() === ENEMY_STATES.PATROL,
  `Revenant does not hear walking footsteps beyond its 3.5m range (state: ${revenantDeaf.getState()})`
)

// Confirm Phantom advances to investigate target and transitions cleanly into SEARCH state without detecting concealed player
const concealedCtx = {
  playerWorldPos: gridToWorld(1, 5, arenaMaze),
  playerGridCell: { row: 1, col: 5 },
  playerMotion: { moved: false, isSprinting: false, actualSpeed: 0 },
  playerHidden: true,
}

let enteredSearch = false
for (let i = 0; i < 80; i += 1) {
  phantom.update(0.05, concealedCtx)
  if (phantom.getState() === ENEMY_STATES.SEARCH) {
    enteredSearch = true
  }
  // Phantom must NEVER transition to CHASE or ATTACK while player is concealed!
  assert(
    phantom.getState() !== ENEMY_STATES.CHASE &&
      phantom.getState() !== ENEMY_STATES.ATTACK,
    'Phantom sweeping search area does NOT auto-discover concealed player'
  )
}
assert(enteredSearch === true, 'Phantom transitioned from INVESTIGATE into SEARCH')

phantom.dispose()
revenantDeaf.dispose()
console.log('✓ Phantom acoustic sensitivity, search behavior, and concealment protection verified')

// 5. Concealment Consistency Across ALL Enemy Archetypes
console.log('Test 5: Concealment Consistency Across Wraith, Phantom, and Revenant')
for (const type of [ENEMY_TYPES.WRAITH, ENEMY_TYPES.PHANTOM, ENEMY_TYPES.REVENANT]) {
  const enemy = new EnemyAgent(`stealth-${type}`, {
    maze: arenaMaze,
    type,
    spawnCell: { row: 3, col: 3 },
  })
  const pos = enemy.getPosition()
  // Hidden player standing directly 0.8m in front inside unobstructed corridor
  const hiddenCtx = {
    playerWorldPos: { x: pos.x, y: 0, z: pos.z - 0.8 },
    playerGridCell: { row: 3, col: 3 },
    playerMotion: { moved: false, isSprinting: false, actualSpeed: 0 },
    playerHidden: true,
  }
  enemy.yaw = 0 // looking directly towards -Z at player

  for (let i = 0; i < 30; i += 1) {
    const res = enemy.update(0.05, hiddenCtx)
    assert(!res?.attackHit, `${type} cannot strike hidden player`)
    assert(
      enemy.getState() !== ENEMY_STATES.CHASE && enemy.getState() !== ENEMY_STATES.ATTACK,
      `${type} cannot detect hidden player via vision or proximity (state: ${enemy.getState()})`
    )
  }

  // Once player concealment ends in plain sight, enemy immediately perceives and engages
  const exposedCtx = { ...hiddenCtx, playerHidden: false }
  enemy.update(0.05, exposedCtx)
  assert(
    enemy.getState() === ENEMY_STATES.ATTACK || enemy.getState() === ENEMY_STATES.CHASE,
    `${type} detects player once no longer hidden (state: ${enemy.getState()})`
  )
  enemy.dispose()
}
console.log('✓ Stealth protection verified uniformly for Wraith, Phantom, and Revenant')

// 6. Procedural Audio Cues Differ by Enemy Archetype
console.log('Test 6: Archetype-Specific Procedural Audio Cues')
const audioEngine = new HorrorAudioEngine({
  createAudioContext: () => createMockAudioContext(),
  autoUnlock: true,
  recordCueHistory: true,
})
audioEngine.setMaze(arenaMaze)
const sAudio = new EnemyAgent('s-aud', { maze: arenaMaze, type: ENEMY_TYPES.WRAITH, spawnCell: { row: 1, col: 2 } })
const hAudio = new EnemyAgent('h-aud', { maze: arenaMaze, type: ENEMY_TYPES.PHANTOM, spawnCell: { row: 1, col: 3 } })
const bAudio = new EnemyAgent('b-aud', { maze: arenaMaze, type: ENEMY_TYPES.REVENANT, spawnCell: { row: 1, col: 4 } })

// Patrol footsteps over 1.2s: Phantom (0.42s) > Wraith (0.56s) > Revenant (0.78s)
for (let i = 0; i < 12; i += 1) {
  audioEngine.update(0.1, {
    playerWorldPos: gridToWorld(1, 3, arenaMaze),
    enemies: [sAudio, hAudio, bAudio],
  })
}
const history = audioEngine.getCueHistory()
const stepCounts = { wraith: 0, phantom: 0, revenant: 0 }
for (const cue of history) {
  if (cue.type === 'enemy_footstep' && cue.enemyType in stepCounts) {
    stepCounts[cue.enemyType] += 1
  }
}
assert(
  stepCounts.phantom >= stepCounts.wraith && stepCounts.wraith >= stepCounts.revenant && stepCounts.revenant >= 1,
  `Step cadence differs by archetype (phantom=${stepCounts.phantom}, wraith=${stepCounts.wraith}, revenant=${stepCounts.revenant})`
)

// Trigger archetype chase alerts & attack hit
sAudio.state = ENEMY_STATES.CHASE
hAudio.state = ENEMY_STATES.CHASE
bAudio.state = ENEMY_STATES.ATTACK
audioEngine.update(0.05, {
  playerWorldPos: gridToWorld(1, 3, arenaMaze),
  enemies: [sAudio, hAudio, bAudio],
  attackHits: [{ enemyId: bAudio.id, enemyType: ENEMY_TYPES.REVENANT, damage: 40, position: bAudio.worldPos }],
})

const afterCues = audioEngine.getCueHistory()
assert(
  afterCues.some((c) => c.type === 'enemy_detect_chase' && c.enemyType === 'phantom'),
  'Records phantom chase alert cue'
)
assert(
  afterCues.some((c) => c.type === 'enemy_attack_hit' && c.enemyType === 'revenant'),
  'Records revenant attack impact cue'
)

sAudio.dispose()
hAudio.dispose()
bAudio.dispose()
audioEngine.dispose()
console.log('✓ Procedural audio footsteps, alerts, and impacts verified per archetype')

// 7. Deterministic Multi-Archetype Seeded Placement & Standard Balancing
console.log('Test 7: Deterministic Seeded Multi-Archetype Placement & Standard Balancing')
const easyA = generateMaze({ difficulty: 'easy', seed: 919191 })
const medA = generateMaze({ difficulty: 'medium', seed: 552233 })
const medB = generateMaze({ difficulty: 'medium', seed: 552233 })
const medDiff = generateMaze({ difficulty: 'medium', seed: 998877 })
const hardA = generateMaze({ difficulty: 'hard', seed: 121212 })
const hardcoreA = generateMaze({ difficulty: 'hardcore', seed: 343434 })

const placedEasyDefault = placeEnemies(easyA)
const placedEasy = placeEnemies(easyA, { count: 2 })
const placedMedA = placeEnemies(medA)
const placedMedB = placeEnemies(medB)
const placedMedDiff = placeEnemies(medDiff)
const placedHardDefault = placeEnemies(hardA)
const placedHard = placeEnemies(hardA, { count: 5 })
const placedHardcoreDefault = placeEnemies(hardcoreA)
const placedHardcore = placeEnemies(hardcoreA, { count: 7 })

assert(placedEasyDefault.length === 3, 'Default enemy placement spawns 3 archetypes on 11x11 maze')
assert(placedMedA.length === 3, 'Default enemy placement spawns 3 archetypes on 17x17 maze')
assert(placedHardDefault.length === 3, 'Default enemy placement spawns 3 archetypes on 23x23 maze')
assert(placedHardcoreDefault.length === 3, 'Default enemy placement spawns 3 archetypes on 31x31 maze')
assert(placedEasy.length === 2, 'Explicit count=2 places 2 enemies')
assert(placedHard.length === 5, 'Explicit count=5 places 5 enemies')
assert(placedHardcore.length === 7, 'Explicit count=7 places 7 enemies')
assert(
  JSON.stringify(placedMedA) === JSON.stringify(placedMedB),
  'Identical maze seeds yield identical enemy placements and patrol routes'
)
assert(
  JSON.stringify(placedMedA) !== JSON.stringify(placedMedDiff),
  'Different seeds yield different enemy placements'
)

const medTypes = new Set(placedMedA.map((p) => p.type))
assert(
  medTypes.has(ENEMY_TYPES.WRAITH) &&
    medTypes.has(ENEMY_TYPES.PHANTOM) &&
    medTypes.has(ENEMY_TYPES.REVENANT),
  'Default maze roster contains Wraith, Phantom, and Revenant archetypes together'
)

const hardTypes = new Set(placedHard.map((p) => p.type))
assert(
  hardTypes.has(ENEMY_TYPES.WRAITH) &&
    hardTypes.has(ENEMY_TYPES.PHANTOM) &&
    hardTypes.has(ENEMY_TYPES.REVENANT),
  '5-enemy roster contains all 3 enemy archetypes'
)

const hardcoreTypes = new Set(placedHardcore.map((p) => p.type))
assert(
  hardcoreTypes.has(ENEMY_TYPES.WRAITH) &&
    hardcoreTypes.has(ENEMY_TYPES.PHANTOM) &&
    hardcoreTypes.has(ENEMY_TYPES.REVENANT),
  '7-enemy 31x31 maze roster contains all 3 enemy archetypes'
)

// Standard uniform archetype config check (independent of removed difficulty modifiers)
const wraithCfgA = getEnemyArchetypeConfig(ENEMY_TYPES.WRAITH, 'easy')
const wraithCfgB = getEnemyArchetypeConfig(ENEMY_TYPES.WRAITH, 'hardcore')
assert(
  wraithCfgA.chaseSpeed === ENEMY_ARCHETYPES[ENEMY_TYPES.WRAITH].chaseSpeed &&
    wraithCfgA.chaseSpeed === wraithCfgB.chaseSpeed &&
    wraithCfgA.visionRange === wraithCfgB.visionRange &&
    wraithCfgA.detectionDelay === wraithCfgB.detectionDelay,
  'Enemy archetype stats remain uniform without difficulty modifiers'
)
assert(
  wraithCfgA.chaseSpeed < 9.0,
  `Fastest enemy chase (${wraithCfgA.chaseSpeed}) stays slower than player sprint (9.0 m/s)`
)

for (const [label, maze, list] of [
  ['11x11', easyA, placedEasy],
  ['17x17', medA, placedMedA],
  ['23x23', hardA, placedHard],
  ['31x31', hardcoreA, placedHardcore],
]) {
  const seenCoords = new Set()
  for (const p of list) {
    assert(
      maze.grid[p.spawnCell.row]?.[p.spawnCell.col] === CELL_TYPES.PATH,
      `${label} ${p.id} spawns on walkable path`
    )
    assert(
      !(p.spawnCell.row === maze.start.row && p.spawnCell.col === maze.start.col),
      `${label} ${p.id} never spawns on player start cell`
    )
    const key = `${p.spawnCell.row},${p.spawnCell.col}`
    assert(!seenCoords.has(key), `${label} spawns do not overlap at (${key})`)
    seenCoords.add(key)

    const path = findShortestPath(maze.grid, maze.start, p.spawnCell)
    assert(path.found === true, `${label} ${p.id} spawn cell is reachable from start`)
  }
}
console.log('✓ Deterministic multi-archetype placement, uniform stats, and walkability verified')

// 8. EnemyManager, MazeSceneEngine, Health/Immunity, Reset & Disposal Integration
console.log('Test 8: EnemyManager & Scene Engine Lifecycle, Immunity & Disposal')
const directMgr = new EnemyManager(null, { autoSpawn: true })
directMgr.setMaze(medA)
assert(directMgr.getEnemies().length === 3, 'EnemyManager spawns 3 archetypes on medium maze')
directMgr.dispose()
assert(directMgr.isDisposed === true, 'Direct EnemyManager disposes cleanly')

const engine = createHeadlessEngine({ skipSpawnSequence: true })
engine.setMaze(medA)
const spawned = engine.getEnemies()
assert(spawned.length === 3, `MazeSceneEngine spawned 3 multi-type enemies (got ${spawned.length})`)
const spawnedTypes = new Set(spawned.map((e) => e.getType()))
assert(spawnedTypes.size === 3, 'All 3 enemy archetypes active simultaneously in scene engine')

for (const enemy of spawned) {
  const c = enemy.getGridCell()
  assert(c && isCellWalkable(c.row, c.col, medA), `Active ${enemy.id} is on walkable cell`)
}

// Verify Revenant damage + immunity window integration via MazeSceneEngine.applyDamage
const hitApplied1 = engine.applyDamage(ENEMY_ARCHETYPES.revenant.attackDamage, {
  enemyId: 'revenant-1',
  enemyType: ENEMY_TYPES.REVENANT,
})
assert(hitApplied1 === true, 'Revenant attack hit applied cleanly')
assert(engine.getHealth().health === 60, `Player health reduced by 40 to 60 HP (got ${engine.getHealth().health})`)
assert(engine.getHealth().isImmune === true, 'Damage immunity active after Revenant strike')

const blockedDuplicate = engine.applyDamage(ENEMY_ARCHETYPES.wraith.attackDamage, {
  enemyId: 'wraith-1',
  enemyType: ENEMY_TYPES.WRAITH,
})
assert(blockedDuplicate === false, 'Duplicate hit during immunity window blocked')
assert(engine.getHealth().health === 60, 'Health preserved during immunity window')

// Game-over trigger from high damage
engine.damageImmunityTimer = 0
engine.applyDamage(40, { enemyId: 'revenant-1', enemyType: ENEMY_TYPES.REVENANT })
engine.damageImmunityTimer = 0
engine.applyDamage(40, { enemyId: 'revenant-1', enemyType: ENEMY_TYPES.REVENANT })
assert(engine.getHealth().health === 0 && engine.getHealth().isGameOver === true, 'Game over reached at 0 HP without negative health')

// Reset combat restores health & resets all enemy states
engine.resetCombat()
assert(engine.getHealth().health === 100 && engine.getHealth().isGameOver === false, 'resetCombat restores health and clears game over')
for (const enemy of engine.getEnemies()) {
  assert(enemy.getState() === ENEMY_STATES.PATROL, `resetCombat restores ${enemy.id} to PATROL`)
}

// Replace maze cleanly across 31x31 and 11x11 mazes (standard 3-enemy roster)
engine.setMaze(hardcoreA)
assert(engine.getEnemies().length === 3, 'Replacing maze spawns standard 3 enemies for 31x31 maze')
assert(
  engine.getEnemies().find((e) => e.getType() === ENEMY_TYPES.WRAITH)?.config.chaseSpeed ===
    wraithCfgA.chaseSpeed,
  'EnemyAgent applies standard Wraith config inside scene engine'
)
engine.setMaze(easyA)
assert(engine.getEnemies().length === 3, 'Replacing maze replaces enemy roster cleanly (3 for 11x11 maze)')

// Full disposal check
const sceneRef = engine.scene
engine.dispose()
assert(engine.isDisposed === true, 'MazeSceneEngine disposed cleanly')
assert(engine.getEnemies().length === 0, 'No enemies remain after MazeSceneEngine dispose')
assert(sceneRef.children.length === 0, 'Scene children cleared cleanly on dispose')

console.log('ALL ENEMY ARCHETYPE TESTS PASSED SUCCESSFULLY!')
