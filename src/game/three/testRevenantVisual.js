// Visual and geometry verification suite for the Revenant enemy archetype
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { generateMaze } from '../generation/mazeGenerator.js'
import {
  buildEnemy,
  disposeEnemy,
  disposeEnemyPools,
  ENEMY_VISUAL_PRESETS,
  getEnemyPoolStats,
  setEnemySensorLightEnabled,
  updateEnemyVisualState,
} from './buildEnemy.js'
import { ENEMY_ARCHETYPES, ENEMY_STATES, ENEMY_TYPES, EnemyAgent } from './EnemyAgent.js'
import { EnemyManager } from './EnemyManager.js'
import { syncEnemyHighContrast } from './highContrastOutlines.js'
import { MazeSceneEngine } from './MazeSceneEngine.js'

console.log('--- RUNNING REVENANT PROCEDURAL APPARITION & RIG TESTS ---')

function countGeometryAndValidate(root) {
  let meshCount = 0
  let pointsCount = 0
  let triangleCount = 0
  let vertexCount = 0
  let particlePointCount = 0

  root.traverse((node) => {
    if (!node.isMesh && !node.isPoints) return
    const geo = node.geometry
    assert.ok(geo && geo.attributes?.position, `Renderable ${node.name} has position attribute`)
    const pos = geo.attributes.position
    for (let i = 0; i < pos.array.length; i += 1) {
      assert.ok(Number.isFinite(pos.array[i]), `${node.name} has finite vertex coordinate`)
    }

    if (node.isMesh) {
      meshCount += 1
      assert.ok(geo.attributes?.normal, `Mesh ${node.name} has normal attribute`)
      const norm = geo.attributes.normal
      for (let i = 0; i < norm.array.length; i += 1) {
        assert.ok(Number.isFinite(norm.array[i]), `Mesh ${node.name} has finite normal coordinate`)
      }
      vertexCount += pos.count
      if (geo.index) {
        triangleCount += Math.floor(geo.index.count / 3)
      } else {
        triangleCount += Math.floor(pos.count / 3)
      }
    } else if (node.isPoints) {
      pointsCount += 1
      particlePointCount += pos.count
    }
  })

  return { meshCount, pointsCount, triangleCount, vertexCount, particlePointCount }
}

disposeEnemyPools()

// 1. Structural Apparition Anatomy, Translucent Layered Shadow Materials, Distorted Proportions & Hover Bounds
console.log('Test 1: Revenant Apparition Anatomy, Translucent Layers, Particles & Tall Silhouette')
{
  const revenant = buildEnemy({ id: 'revenant-inspect', type: 'revenant' })
  const stats = countGeometryAndValidate(revenant)

  assert.equal(stats.meshCount, 16, `Revenant builds 16 articulated meshes (got ${stats.meshCount})`)
  assert.equal(stats.pointsCount, 2, `Revenant includes 2 procedural drifting particle clouds (got ${stats.pointsCount})`)
  assert.ok(stats.particlePointCount >= 100, `Revenant particle clouds contain >= 100 spectral motes (got ${stats.particlePointCount})`)
  assert.ok(
    stats.triangleCount >= 3500 && stats.triangleCount <= 16000,
    `Revenant carries sculpted procedural apparition detail (${stats.triangleCount} triangles)`
  )

  revenant.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(revenant)
  const height = box.max.y - box.min.y
  assert.ok(
    height >= 2.25 && height <= 2.95 && box.max.y < 3.0,
    `Revenant has towering supernatural proportions under 3m ceiling (minY=${box.min.y.toFixed(3)}, maxY=${box.max.y.toFixed(3)}, height=${height.toFixed(3)})`
  )

  // Verify the solid/hovering mesh body stays hovered cleanly above ground (no floor clipping)
  const torsoWorldBox = new THREE.Box3()
  revenant.traverse((node) => {
    if (node.isMesh) {
      torsoWorldBox.expandByObject(node)
    }
  })
  assert.ok(
    torsoWorldBox.min.y >= 0.01 && torsoWorldBox.min.y <= 0.2,
    `Revenant hovering mist legs float just above floor without z-fighting (mesh minY=${torsoWorldBox.min.y.toFixed(3)})`
  )

  const expectedNames = [
    'maze-enemy-revenant-torso',
    'maze-enemy-revenant-shroud',
    'maze-enemy-revenant-neck',
    'maze-enemy-revenant-head',
    'maze-enemy-revenant-veil',
    'maze-enemy-sensor-eye',
    'maze-enemy-revenant-leg-left',
    'maze-enemy-revenant-leg-right',
    'maze-enemy-revenant-upper-arm-left',
    'maze-enemy-revenant-shoulder-rag-left',
    'maze-enemy-revenant-forearm-left',
    'maze-enemy-revenant-hand-left',
    'maze-enemy-revenant-upper-arm-right',
    'maze-enemy-revenant-shoulder-rag-right',
    'maze-enemy-revenant-forearm-right',
    'maze-enemy-revenant-hand-right',
    'maze-enemy-revenant-particles-inner',
    'maze-enemy-revenant-particles-outer',
  ]
  for (const name of expectedNames) {
    assert.ok(revenant.getObjectByName(name), `Revenant includes expected part: ${name}`)
  }

  for (const legacyName of [
    'maze-enemy-carapace',
    'maze-enemy-chest-plate',
    'maze-enemy-pauldron-left',
    'maze-enemy-pauldron-right',
    'maze-enemy-reactor-left',
    'maze-enemy-reactor-right',
    'maze-enemy-blade-hand-left',
    'maze-enemy-claw-left',
  ]) {
    assert.equal(revenant.getObjectByName(legacyName), undefined, `Revenant omits old mechanical part: ${legacyName}`)
  }

  // Verify distorted torso/shoulder/neck/head positioning
  const rig = revenant.userData.rig
  assert.ok(
    rig.leftArmPivot.position.y > rig.rightArmPivot.position.y + 0.04,
    `Revenant shoulders are unnaturally skewed (leftY=${rig.leftArmPivot.position.y}, rightY=${rig.rightArmPivot.position.y})`
  )
  assert.ok(
    Math.abs(rig.neckPivot.rotation.z) > 0.05 && Math.abs(rig.headPivot.rotation.z) > 0.08,
    'Revenant exhibits unnatural craned neck & tilted head positioning'
  )

  // Verify translucent shadow materials, fading vertex colors, and circular additive point material
  const coreMat = rig.materials.chassis
  const shroudMat = rig.materials.plating
  const veilMat = rig.materials.spines
  const particleMat = rig.materials.hardware
  const eyeMat = rig.materials.sensor

  assert.equal(coreMat.transparent, false, 'Revenant opaque void core prevents translucent depth-sorting glitches')
  assert.equal(coreMat.vertexColors, true, 'Revenant dark body uses fading vertex color gradient')
  assert.equal(shroudMat.transparent, true, 'Revenant layered shroud uses translucent fading shadow material')
  assert.equal(shroudMat.side, THREE.DoubleSide, 'Revenant tattered shroud renders double-sided')
  assert.equal(shroudMat.depthWrite, false, 'Revenant outer shroud avoids self-occlusion artifacts via depthWrite=false')
  assert.equal(veilMat.transparent, true, 'Revenant head veil is translucent')
  assert.equal(veilMat.depthWrite, false, 'Revenant head veil disables depthWrite cleanly')
  assert.equal(revenant.getObjectByName('maze-enemy-revenant-shroud').renderOrder, 2, 'Revenant shroud sorts after opaque core')
  assert.equal(particleMat.isPointsMaterial, true, 'Revenant particle material is Three.PointsMaterial')
  assert.equal(particleMat.blending, THREE.AdditiveBlending, 'Revenant spectral particles glow additively')
  assert.equal(typeof particleMat.onBeforeCompile, 'function', 'Revenant point material compiles circular glow + per-mote drift shader')
  assert.ok(rig.particleInner.geometry.attributes.aPhase, 'Inner spectral particles include per-mote aPhase attribute')
  assert.ok(rig.particleOuter.geometry.attributes.aPhase, 'Outer spectral particles include per-mote aPhase attribute')
  assert.ok(rig.particleUniforms?.uTime && rig.particleUniforms?.uMotionScale, 'Revenant exposes per-instance shader uniforms')
  assert.equal(rig.leftLegPivot.parent, rig.upperBodyPivot, 'Revenant shadow legs parent under upperBodyPivot to sync hover bob')
  assert.equal(rig.rightLegPivot.parent, rig.upperBodyPivot, 'Revenant shadow legs parent under upperBodyPivot to sync hover bob')
  assert.ok(eyeMat.emissiveIntensity >= 0.7 && eyeMat.emissiveIntensity <= 1.2, 'Revenant starts with faint supernatural glowing eyes')

  // Verify vertex colors on shroud fade dark near ragged tips
  const shroudCol = revenant.getObjectByName('maze-enemy-revenant-shroud').geometry.attributes.color
  let minLum = Infinity
  let maxLum = -Infinity
  for (let i = 0; i < shroudCol.count; i += 1) {
    const lum = (shroudCol.getX(i) + shroudCol.getY(i) + shroudCol.getZ(i)) / 3
    if (lum < minLum) minLum = lum
    if (lum > maxLum) maxLum = lum
  }
  assert.ok(
    minLum < 0.25 && maxLum > 0.65,
    `Revenant shroud vertex shading fades between luminous mantle (${maxLum.toFixed(2)}) and dark tatter wisps (${minLum.toFixed(2)})`
  )

  // Verify all rig pivots
  for (const pivotKey of [
    'upperBodyPivot',
    'shroudPivot',
    'neckPivot',
    'headPivot',
    'leftLegPivot',
    'rightLegPivot',
    'leftArmPivot',
    'rightArmPivot',
    'leftElbowPivot',
    'rightElbowPivot',
    'leftWristPivot',
    'rightWristPivot',
    'particleInner',
    'particleOuter',
  ]) {
    assert.ok(rig[pivotKey], `Revenant rig exposes ${pivotKey}`)
  }

  // Dynamic eye state update & sensor light toggle
  updateEnemyVisualState(revenant, ENEMY_STATES.CHASE)
  assert.equal(eyeMat.color.getHex(), ENEMY_VISUAL_PRESETS.revenant.sensorChase)
  updateEnemyVisualState(revenant, ENEMY_STATES.ATTACK)
  assert.equal(eyeMat.color.getHex(), 0xff0033)
  assert.ok(eyeMat.emissiveIntensity >= 2.0, 'Revenant eyes flare intensely during attack')
  setEnemySensorLightEnabled(revenant, false)
  assert.equal(rig.sensorLight, null)
  setEnemySensorLightEnabled(revenant, true)
  assert.ok(rig.sensorLight && rig.sensorLight.position.y > 0.1, 'Re-enabled light aligns with Revenant face')

  // Verify high-contrast outline encloses rest-pose mesh silhouette (excluding ambient particle points)
  syncEnemyHighContrast(revenant, true)
  revenant.updateMatrixWorld(true)
  const outlineBox = new THREE.Box3().setFromObject(revenant.userData.highContrastOutline)
  assert.ok(
    outlineBox.min.x <= torsoWorldBox.min.x &&
      outlineBox.max.x >= torsoWorldBox.max.x &&
      outlineBox.min.y <= torsoWorldBox.min.y &&
      outlineBox.max.y >= torsoWorldBox.max.y &&
      outlineBox.min.z <= torsoWorldBox.min.z &&
      outlineBox.max.z >= torsoWorldBox.max.z,
    'Revenant high-contrast outline encloses rest-pose mesh silhouette'
  )
  syncEnemyHighContrast(revenant, false)

  console.log(
    `Metrics: meshes=${stats.meshCount}, points=${stats.pointsCount} (${stats.particlePointCount} motes), tris=${stats.triangleCount}, verts=${stats.vertexCount}, height=${height.toFixed(3)}m`
  )
  disposeEnemy(revenant)
}

// 2. Shared Pool Cap & Clean Disposal Verification Across All 3 Archetypes
console.log('Test 2: Wraith + Phantom + Revenant Shared Pool Ceiling & Clean Disposal')
{
  disposeEnemyPools()
  const wraith = buildEnemy({ id: 'pool-w', type: 'wraith' })
  const phantom = buildEnemy({ id: 'pool-p', type: 'phantom' })
  const revenant = buildEnemy({ id: 'pool-r', type: 'revenant' })

  const poolStats = getEnemyPoolStats()
  assert.ok(
    poolStats.geometries <= 45,
    `Total pooled enemy geometries across Wraith + Phantom + Revenant stays <= 45 (got ${poolStats.geometries})`
  )
  console.log(`Pool Stats (All 3 Archetypes): geometries=${poolStats.geometries}, materials=${poolStats.materials}`)

  disposeEnemy(wraith)
  disposeEnemy(phantom)
  disposeEnemy(revenant)
  disposeEnemyPools()
  assert.equal(getEnemyPoolStats().geometries, 0)
  assert.equal(getEnemyPoolStats().materials, 0)
}

// 3. Articulated Spectral Animations, Drifting Particles & Preserved Revenant Gameplay
console.log('Test 3: Revenant Articulated Animations, Spectral Drift & Preserved Revenant Gameplay')
{
  const maze = generateMaze({ difficulty: 'hardcore', seed: 1337 })
  const agent = new EnemyAgent('revenant-ai-check', {
    maze,
    type: ENEMY_TYPES.REVENANT,
    spawnCell: { row: 1, col: 1 },
  })
  const rig = agent.mesh.userData.rig

  // Preserved Revenant gameplay & combat balance
  assert.equal(agent.config.attackDamage, ENEMY_ARCHETYPES.revenant.attackDamage, 'Revenant damage remains 40')
  assert.equal(agent.config.attackRange, ENEMY_ARCHETYPES.revenant.attackRange, 'Revenant attackRange remains 2.05m')
  assert.equal(agent.config.radius, ENEMY_ARCHETYPES.revenant.radius, 'Revenant collision radius remains 0.64m')

  // Idle spectral hover, shroud distortion & particle drift
  agent.state = ENEMY_STATES.IDLE
  agent.idleTimer = 2.0
  agent.update(0.35, null)
  const particleRot0 = rig.particleInner.rotation.y
  const shroudScale0 = rig.shroudPivot.scale.x
  assert.ok(
    Math.abs(rig.neckPivot.rotation.z) > 0.04 && Math.abs(rig.headPivot.rotation.z) > 0.05,
    'Revenant maintains eerie tilted neck & head during idle'
  )

  agent.update(0.35, null)
  assert.notEqual(rig.particleInner.rotation.y, particleRot0, 'Revenant inner particle cloud drifts over time')
  assert.notEqual(rig.shroudPivot.scale.x, shroudScale0, 'Revenant outer shroud subtly ripples over time')
  assert.ok(rig.particleUniforms.uTime.value > 0, 'Revenant shader uTime advances cleanly over update steps')

  // Patrol glide (-Z front: trailing legs < 0)
  agent.state = ENEMY_STATES.PATROL
  agent._animateLimbs(1.2, 0.45)
  assert.ok(
    rig.leftLegPivot.rotation.x < 0 &&
      rig.rightLegPivot.rotation.x < 0 &&
      Math.abs(rig.leftLegPivot.rotation.x - rig.rightLegPivot.rotation.x) > 0.1,
    'Revenant articulates trailing shadow legs behind (-Z) forward patrol glide'
  )

  // Investigate & Search craned alert
  agent.state = ENEMY_STATES.INVESTIGATE
  agent._animateLimbs(0.9, 0.5)
  assert.ok(
    rig.upperBodyPivot.rotation.x <= -0.18 && rig.leftElbowPivot.rotation.x > 0.4,
    'Revenant looms forward (-Z) with crooked flexed arms while investigating'
  )

  agent.state = ENEMY_STATES.SEARCH
  agent._animateLimbs(1.5, 0.5)
  assert.ok(rig.neckPivot.rotation.x <= -0.2, 'Revenant cranes elongated neck forward (-Z) during search')

  // Chase predatory spectral surge
  agent.state = ENEMY_STATES.CHASE
  agent._animateLimbs(0.6, 0.7)
  assert.ok(
    rig.upperBodyPivot.rotation.x <= -0.25 &&
      rig.leftArmPivot.rotation.x > 0.5 &&
      rig.rightArmPivot.rotation.x > 0.5,
    'Revenant reaches forward (-Z) with elongated clawed arms during chase'
  )

  // Attack windup -> forward overhead cleave -> ceiling/floor bounds & hit sync
  assert.equal(ENEMY_ARCHETYPES.revenant.attackHitDelay, 0.58, 'Revenant attackHitDelay tuned to downward cleave apex')
  agent.resetAttackState()
  agent.state = ENEMY_STATES.ATTACK
  agent._animateAttack(0.35)
  assert.ok(
    Math.abs(rig.leftArmPivot.rotation.x - rig.rightArmPivot.rotation.x) < 1e-4 &&
      rig.leftArmPivot.rotation.x > 1.0,
    'Revenant preserves symmetric overhead double-arm cleave windup (+rx forward/up)'
  )
  agent._animateAttack(0.6)
  assert.ok(
    rig.upperBodyPivot.rotation.x < -0.2 && rig.leftArmPivot.rotation.x > 0.3 && rig.leftArmPivot.rotation.x < 1.2,
    'Revenant slams arms down sharply forward (-Z) through strike'
  )

  // Verify ceiling clearance (<= 2.65m) and floor clearance (>= 0.01m) across full attack cycle
  let peakAttackY = -Infinity
  let lowestAttackY = Infinity
  for (let p = 0; p <= 1.001; p += 0.05) {
    agent._animateAttack(Math.min(1, p))
    agent.mesh.updateMatrixWorld(true)
    const meshBox = new THREE.Box3()
    agent.mesh.traverse((node) => {
      if (node.isMesh) meshBox.expandByObject(node)
    })
    peakAttackY = Math.max(peakAttackY, meshBox.max.y)
    lowestAttackY = Math.min(lowestAttackY, meshBox.min.y)
  }
  assert.ok(
    peakAttackY <= 2.65 && lowestAttackY >= 0.01,
    `Revenant attack remains safely below 3m ceiling & above floor (minY=${lowestAttackY.toFixed(3)}, maxY=${peakAttackY.toFixed(3)})`
  )

  // Hit-sync check entering from CHASE
  agent.resetAttackState()
  agent.state = ENEMY_STATES.CHASE
  agent._animateLimbs(0.4, 0.7)
  const pos = agent.getPosition()
  const closePlayerCtx = {
    playerWorldPos: { x: pos.x, y: 0, z: pos.z - 1.2 },
    playerGridCell: agent.getGridCell(),
    playerMotion: { moved: false, isSprinting: false, actualSpeed: 0 },
  }
  agent.yaw = 0
  let hitProgress = null
  const steps = Math.ceil(agent.config.attackDuration / 0.05)
  for (let s = 0; s < steps; s += 1) {
    const res = agent.update(0.05, closePlayerCtx)
    const prog = agent.attackTimer / agent.config.attackDuration
    if (s > 0 && agent.state === ENEMY_STATES.ATTACK && prog < 0.35) {
      assert.equal(res?.attackHit, null, 'Revenant never deals damage during overhead raise windup')
    }
    if (res?.attackHit) {
      hitProgress = (s * 0.05) / agent.config.attackDuration
    }
  }
  assert.ok(
    hitProgress !== null && hitProgress >= 0.45 && hitProgress <= 0.68,
    `Revenant attackHit fires inside downward cleave impact window (progress=${hitProgress?.toFixed(3)})`
  )

  // Runtime particlesEnabled & reducedMotion propagation through EnemyManager & MazeSceneEngine
  const directMgr = new EnemyManager(null, { autoSpawn: true, particlesEnabled: false, reducedMotion: true })
  directMgr.setMaze(maze)
  const mgrRevenant = directMgr.getEnemies().find((e) => e.getType() === ENEMY_TYPES.REVENANT)
  assert.ok(mgrRevenant, 'EnemyManager spawns Revenant on hardcore maze')
  assert.equal(mgrRevenant.mesh.userData.rig.particleInner.visible, false, 'EnemyManager constructor particlesEnabled=false hides particles')
  assert.equal(mgrRevenant.mesh.userData.rig.particleUniforms.uMotionScale.value, 0.3, 'EnemyManager constructor reducedMotion=true scales shader motion')
  directMgr.setParticlesEnabled(true)
  directMgr.setReducedMotion(false)
  assert.equal(mgrRevenant.mesh.userData.rig.particleInner.visible, true, 'EnemyManager.setParticlesEnabled toggles particles cleanly')
  assert.equal(mgrRevenant.mesh.userData.rig.particleUniforms.uMotionScale.value, 1.0, 'EnemyManager.setReducedMotion restores shader motion cleanly')
  directMgr.dispose()

  const mockHost = { appendChild: () => {}, removeChild: () => {}, clientWidth: 640, clientHeight: 480 }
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
  const engine = new MazeSceneEngine(mockHost, { createRenderer: () => mockRenderer })
  engine.setMaze(maze)
  engine.updateGraphicsConfig({ particlesEnabled: false })
  engine.updateHorrorConfig({ reducedMotion: true })
  const sceneRevenant = engine.getEnemies().find((e) => e.getType() === ENEMY_TYPES.REVENANT)
  assert.ok(sceneRevenant, 'Scene spawns Revenant on hardcore maze')
  assert.equal(sceneRevenant.mesh.userData.rig.particleInner.visible, false, 'particlesEnabled=false hides Revenant inner particle cloud')
  assert.equal(sceneRevenant.mesh.userData.rig.particleOuter.visible, false, 'particlesEnabled=false hides Revenant outer particle cloud')
  assert.equal(sceneRevenant.mesh.userData.rig.particleUniforms.uMotionScale.value, 0.3, 'reducedMotion=true dampens Revenant shader uMotionScale to 0.3')
  engine.updateGraphicsConfig({ particlesEnabled: true })
  assert.equal(sceneRevenant.mesh.userData.rig.particleInner.visible, true, 'particlesEnabled=true restores Revenant inner particle cloud')
  engine.dispose()

  // Full patrol and chase gait ceiling/floor clearance
  for (let p = 0; p <= Math.PI * 2; p += 0.4) {
    agent.state = ENEMY_STATES.CHASE
    agent._animateLimbs(p, 0.7)
    agent.mesh.updateMatrixWorld(true)
    const gaitBox = new THREE.Box3()
    agent.mesh.traverse((node) => {
      if (node.isMesh) gaitBox.expandByObject(node)
    })
    assert.ok(
      gaitBox.max.y <= 2.65 && gaitBox.min.y >= 0.01,
      `Revenant chase gait stays under ceiling & above floor at phase ${p.toFixed(2)} (minY=${gaitBox.min.y.toFixed(3)}, maxY=${gaitBox.max.y.toFixed(3)})`
    )
  }

  // Smooth damped state transitions (no single-frame snap across idle/patrol/investigate/chase/attack/recovery)
  {
    const sampleJoints = () => [
      rig.upperBodyPivot.rotation.x,
      rig.leftArmPivot.rotation.x,
      rig.rightArmPivot.rotation.x,
      rig.leftLegPivot.rotation.x,
      rig.rightLegPivot.rotation.x,
      rig.headPivot.rotation.x,
    ]
    const dt = 1 / 60
    let prev = sampleJoints()
    const checkTransition = (label, nextState, stepFn) => {
      agent.state = nextState
      stepFn()
      const cur = sampleJoints()
      for (let j = 0; j < cur.length; j += 1) {
        const delta = Math.abs(cur[j] - prev[j])
        assert.ok(delta < 0.22, `Revenant ${label} joint[${j}] transitions smoothly without snap (delta=${delta.toFixed(4)})`)
      }
      prev = cur
    }
    checkTransition('IDLE->PATROL', ENEMY_STATES.PATROL, () => agent._animateLimbs(0.4, 0.45, dt))
    checkTransition('PATROL->CHASE', ENEMY_STATES.CHASE, () => agent._animateLimbs(1.1, 0.7, dt))
    agent._captureAttackStartPose()
    agent.isAttacking = true
    checkTransition('CHASE->ATTACK', ENEMY_STATES.ATTACK, () => agent._animateAttack(0.05))
    checkTransition('ATTACK->CHASE', ENEMY_STATES.CHASE, () => agent._animateLimbs(1.3, 0.7, dt))
    checkTransition('CHASE->IDLE', ENEMY_STATES.IDLE, () => agent._dampLimbs(dt))
  }

  agent.state = ENEMY_STATES.ATTACK
  updateEnemyVisualState(agent.mesh, ENEMY_STATES.ATTACK)
  agent.resetAttackState()
  assert.equal(agent.getState(), ENEMY_STATES.PATROL, 'resetAttackState restores PATROL')
  assert.ok(
    Math.abs(rig.shroudPivot.scale.x - 1) <= 0.045,
    'resetAttackState restores shroud distortion to gentle idle envelope'
  )
  assert.equal(
    rig.materials.sensor.color.getHex(),
    ENEMY_VISUAL_PRESETS.revenant.sensorNormal,
    'resetAttackState restores normal Revenant ocular color from attack red'
  )

  agent.dispose()
  disposeEnemyPools()
}

console.log('ALL REVENANT VISUAL & RIG TESTS PASSED.')
