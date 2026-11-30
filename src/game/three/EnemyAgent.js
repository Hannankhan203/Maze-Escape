import {
  ENEMY_ARCHETYPES,
  ENEMY_TYPES,
  getEnemyArchetypeConfig,
  normalizeEnemyType,
} from '../generation/enemyPlacement.js'
import { findShortestPath } from '../generation/pathfinder.js'
import { isCellWalkable, resolveGridCollision } from '../world/gridCollision.js'
import { CELL_SIZE, gridToWorld, worldToGrid } from '../world/worldCoords.js'
import {
  buildEnemy,
  disposeEnemy,
  setEnemyWatchersEyeReveal,
  updateEnemyVisualState,
} from './buildEnemy.js'

export { ENEMY_ARCHETYPES, ENEMY_TYPES }

export const TIME_FRAGMENT_RADIUS_TILES = 8
export const TIME_FRAGMENT_SPEED_MULTIPLIER = 0.5
export const WATCHERS_EYE_RADIUS_TILES = 10
export const ECHO_PULSE_RADIUS_TILES = 6
export const ECHO_PULSE_STUN_DURATION_SEC = 2.0

export const ENEMY_STATES = {
  IDLE: 'idle',
  PATROL: 'patrol',
  INVESTIGATE: 'investigate',
  CHASE: 'chase',
  SEARCH: 'search',
  ATTACK: 'attack',
}

export const DEFAULT_ENEMY_CONFIG = ENEMY_ARCHETYPES[ENEMY_TYPES.STALKER]


/**
 * Checks whether line of sight is clear between two world positions on the maze grid.
 * Samples along the 2D ray in small intervals to detect any blocking wall cells.
 */
export function checkLineOfSight(fromPos, toPos, maze) {
  if (!maze?.grid || !fromPos || !toPos) return false

  const dx = toPos.x - fromPos.x
  const dz = toPos.z - fromPos.z
  const dist = Math.hypot(dx, dz)
  if (dist < 0.25) return true

  const step = 0.35
  const steps = Math.floor(dist / step)
  const ux = dx / dist
  const uz = dz / dist

  for (let i = 1; i < steps; i += 1) {
    const sx = fromPos.x + ux * (i * step)
    const sz = fromPos.z + uz * (i * step)
    const cell = worldToGrid(sx, sz, maze)
    if (!cell || !isCellWalkable(cell.row, cell.col, maze)) {
      return false
    }
  }

  const endCell = worldToGrid(toPos.x, toPos.z, maze)
  if (!endCell || !isCellWalkable(endCell.row, endCell.col, maze)) {
    return false
  }

  return true
}

/**
 * Generates an automatic 3-4 node patrol loop in the maze across different quadrants.
 */
export function generateDefaultPatrolRoute(maze, startCell = null) {
  if (!maze?.grid) return []

  const rows = maze.grid.length
  const cols = maze.grid[0].length
  const midRow = Math.floor(rows / 2)
  const midCol = Math.floor(cols / 2)

  const quadrants = [
    { minR: 1, maxR: midRow, minC: 1, maxC: midCol },
    { minR: 1, maxR: midRow, minC: midCol, maxC: cols - 2 },
    { minR: midRow, maxR: rows - 2, minC: midCol, maxC: cols - 2 },
    { minR: midRow, maxR: rows - 2, minC: 1, maxC: midCol },
  ]

  const waypoints = []
  if (startCell && isCellWalkable(startCell.row, startCell.col, maze)) {
    waypoints.push({ row: startCell.row, col: startCell.col })
  }

  for (let q = 0; q < quadrants.length; q += 1) {
    const quad = quadrants[q]
    let found = null
    for (let r = quad.minR; r <= quad.maxR; r += 1) {
      for (let c = quad.minC; c <= quad.maxC; c += 1) {
        if (maze.grid[r][c] === 0) {
          const sR = maze.start?.row ?? 1
          const sC = maze.start?.col ?? 1
          const distToStart = Math.abs(r - sR) + Math.abs(c - sC)
          if (distToStart > 1) {
            found = { row: r, col: c }
            break
          }
        }
      }
      if (found) break
    }
    if (found) {
      // Only add if not identical to last
      const last = waypoints[waypoints.length - 1]
      if (!last || last.row !== found.row || last.col !== found.col) {
        waypoints.push(found)
      }
    }
  }

  const fallback = startCell && isCellWalkable(startCell.row, startCell.col, maze)
    ? [{ row: startCell.row, col: startCell.col }]
    : [{ row: maze.grid.length - 2, col: maze.grid[0].length - 2 }]

  return waypoints.length >= 2 ? waypoints : fallback
}

/**
 * Reusable, autonomous EnemyAgent for 3D maze gameplay.
 * Supports IDLE, PATROL, INVESTIGATE, CHASE, and SEARCH states with authoritative
 * grid pathfinding, vision/hearing detection, and zero-allocation updates.
 */
export class EnemyAgent {
  constructor(id = 'stalker-1', options = {}) {
    this.id = id
    this.isDisposed = false
    this.type = normalizeEnemyType(options?.type || options?.archetype)
    this._configOverrides =
      options?.config && typeof options.config === 'object'
        ? { ...options.config }
        : null
    const level = Number(options?.level ?? options?.maze?.level ?? 1)
    const enemyConfig =
      options?.enemyConfig ??
      options?.maze?.enemyConfig ??
      options?.config ??
      null
    const archetypeConfig = getEnemyArchetypeConfig(this.type, level, enemyConfig)
    this.config = {
      ...archetypeConfig,
      ...(this._configOverrides || {}),
    }

    this.maze = options?.maze || null
    this.spawnCell = options?.spawnCell ? { ...options.spawnCell } : null
    this.isManual = Boolean(options?.isManual || options?.placementOrigin === 'manual')
    this.placementOrigin = options?.placementOrigin || (this.isManual ? 'manual' : 'automatic')
    this.manualId = options?.manualId || null
    this.placementPreference = options?.placementPreference || 'auto'
    this.state = ENEMY_STATES.PATROL
    this.worldPos = { x: 0, y: 0, z: 0 }
    this.yaw = Number.isFinite(options?.yaw) ? options.yaw : 0

    // Navigation and pathing
    this.patrolRoute = Array.isArray(options?.patrolRoute)
      ? [...options.patrolRoute]
      : []
    this.currentPatrolIndex = 0
    this.currentPathWaypoints = [] // array of { x, z }
    this.currentPathIndex = 0
    this.targetGridCell = null
    this.repathCooldown = 0
    this._repathSlot = Number.isInteger(options?.repathSlot) ? Math.max(0, options.repathSlot) : 0
    this._repathSlotCount = Number.isInteger(options?.repathSlotCount)
      ? Math.max(1, options.repathSlotCount)
      : 1
    this._needsImmediateRepath = false
    this._deferredRepathFrames = 0
    this._chaseStuckCount = 0
    this._stuckTimer = 0
    this._stuckRecoveryTimer = 0
    this._lastWorldPos = { x: this.worldPos.x, z: this.worldPos.z }
    this._failedNavAttempts = 0

    // Perception & AI state timers
    this.awareness = 0
    this.idleTimer = 0
    this.searchTimer = 0
    this.loseSightTimer = 0
    this.lastKnownPlayerPos = null
    this.lastKnownPlayerCell = null
    this.investigateTarget = null
    this.stridePhase = 0
    this.hoverPhase = 0

    // Combat & Attack state
    this.attackTimer = 0
    this.attackCooldownTimer = 0
    this.hasDealtDamageInAttack = false

    // Phase 4 collectible effect states (Time Fragment, Watcher's Eye, Echo Pulse)
    this.isTimeSlowed = false
    this.speedMultiplier = 1.0
    this.isWatchersEyeRevealed = false
    this.isStunned = false
    this.stunTimer = 0
    this._preStunState = null
    this._lastStunEventId = null

    // Runtime visual & accessibility settings + zero-allocation attack transition cache
    this._particlesEnabled =
      typeof options?.particlesEnabled === 'boolean' ? options.particlesEnabled : true
    this._reducedMotion = Boolean(options?.reducedMotion)
    this._spectralTime = 0
    this._attackStartPose = {
      upperY: 0,
      upperRx: 0,
      upperRy: 0,
      upperRz: 0,
      lowerRobeRx: 0,
      neckRx: 0,
      neckRz: 0,
      headRx: 0,
      headRy: 0,
      headRz: 0,
      leftArmRx: 0,
      leftArmRz: 0,
      rightArmRx: 0,
      rightArmRz: 0,
      leftElbowRx: 0,
      rightElbowRx: 0,
      leftWristRx: 0,
      leftWristRz: 0,
      rightWristRx: 0,
      rightWristRz: 0,
      leftLegRx: 0,
      rightLegRx: 0,
      leftKneeRx: 0,
      rightKneeRx: 0,
    }

    // Procedural 3D Mesh
    this.mesh = buildEnemy({
      id: this.id,
      type: this.type,
      maze: this.maze,
      spawnCell: options?.spawnCell,
      position: options?.position,
      yaw: this.yaw,
      sensorLightEnabled: options?.sensorLightEnabled,
      config: options?.modelConfig,
    })

    if (this.mesh) {
      this.worldPos.x = this.mesh.position.x
      this.worldPos.y = this.mesh.position.y
      this.worldPos.z = this.mesh.position.z
    }

    this._applyRuntimeVisualSettings()
    this._captureAttackStartPose()

    if (this.maze && this.patrolRoute.length === 0) {
      const curCell = this.getGridCell()
      this.patrolRoute = generateDefaultPatrolRoute(this.maze, curCell)
    }
  }

  _applyRuntimeVisualSettings() {
    const rig = this.mesh?.userData?.rig
    if (!rig) return
    if (rig.particleInner) {
      rig.particleInner.visible = Boolean(this._particlesEnabled)
    }
    if (rig.particleOuter) {
      rig.particleOuter.visible = Boolean(this._particlesEnabled)
    }
    if (rig.particleUniforms?.uMotionScale) {
      rig.particleUniforms.uMotionScale.value = this._reducedMotion ? 0.3 : 1.0
    }
  }

  setParticlesEnabled(enabled) {
    this._particlesEnabled = Boolean(enabled)
    this._applyRuntimeVisualSettings()
  }

  setReducedMotion(enabled) {
    this._reducedMotion = Boolean(enabled)
    this._applyRuntimeVisualSettings()
  }

  getType() {
    return this.type
  }

  getMesh() {
    return this.mesh
  }

  getState() {
    return this.state
  }

  getPosition() {
    return { ...this.worldPos }
  }

  getGridCell() {
    if (!this.maze) return null
    return worldToGrid(this.worldPos.x, this.worldPos.z, this.maze)
  }

  setWatchersEyeReveal(revealed, elapsedSec = this._spectralTime) {
    this.isWatchersEyeRevealed = Boolean(revealed)
    if (this.mesh) {
      setEnemyWatchersEyeReveal(this.mesh, this.isWatchersEyeRevealed, elapsedSec)
    }
    return this.isWatchersEyeRevealed
  }

  clearTemporaryEffects() {
    this.isTimeSlowed = false
    this.speedMultiplier = 1.0
    this.isStunned = false
    this.stunTimer = 0
    this._preStunState = null
    this._lastStunEventId = null
    this.setWatchersEyeReveal(false, 0)
    if (this.mesh) {
      updateEnemyVisualState(this.mesh, this.state, {
        stunned: false,
        slowed: false,
      })
    }
  }

  applyStun(durationSec = ECHO_PULSE_STUN_DURATION_SEC, eventId = null) {
    if (this.isDisposed) return false
    if (
      eventId !== null &&
      eventId !== undefined &&
      this._lastStunEventId === eventId
    ) {
      return false
    }

    const safeDuration = Math.max(0, Number(durationSec) || 0)
    if (safeDuration <= 0) return false

    if (eventId !== null && eventId !== undefined) {
      this._lastStunEventId = eventId
    }

    if (!this.isStunned) {
      if (this.state === ENEMY_STATES.ATTACK) {
        this.attackTimer = 0
        this.hasDealtDamageInAttack = false
        this._preStunState = ENEMY_STATES.CHASE
        this.state = ENEMY_STATES.CHASE
      } else {
        this._preStunState = this.state
      }
    }

    this.isStunned = true
    this.stunTimer = Math.max(this.stunTimer || 0, safeDuration)
    if (this.mesh) {
      updateEnemyVisualState(this.mesh, this.state, {
        stunned: true,
        slowed: this.isTimeSlowed,
      })
    }
    return true
  }

  resetAttackState() {
    this.attackTimer = 0
    this.attackCooldownTimer = 0
    this.hasDealtDamageInAttack = false
    this._needsImmediateRepath = false
    this._deferredRepathFrames = 0
    this._chaseStuckCount = 0
    this._stuckTimer = 0
    this._stuckRecoveryTimer = 0
    this._failedNavAttempts = 0
    this._lastWorldPos = { x: this.worldPos.x, z: this.worldPos.z }
    this._spectralTime = 0
    if (this.state === ENEMY_STATES.ATTACK) {
      this.state = ENEMY_STATES.PATROL
    }
    this.clearTemporaryEffects()
    const rig = this.mesh?.userData?.rig
    if (rig?.upperBodyPivot) {
      rig.upperBodyPivot.rotation.set(0, 0, 0)
      if (rig.restPose?.hipHeight !== undefined) {
        rig.upperBodyPivot.position.y = rig.restPose.hipHeight
      }
    }
    if (rig?.lowerRobePivot) rig.lowerRobePivot.rotation.set(0, 0, 0)
    if (rig?.shroudPivot) {
      rig.shroudPivot.rotation.set(0, 0, 0)
      rig.shroudPivot.scale.set(1, 1, 1)
    }
    if (rig?.particleInner) {
      rig.particleInner.rotation.set(0, 0, 0)
      rig.particleInner.position.set(0, 0, 0)
    }
    if (rig?.particleOuter) {
      rig.particleOuter.rotation.set(0, 0, 0)
      rig.particleOuter.position.set(0, 0, 0)
    }
    if (rig?.particleUniforms) {
      rig.particleUniforms.uTime.value = 0
      rig.particleUniforms.uAlertBoost.value = 0
    }
    if (rig?.neckPivot) rig.neckPivot.rotation.set(0, 0, 0)
    if (rig?.headPivot) rig.headPivot.rotation.set(0, 0, 0)
    if (rig?.leftElbowPivot) rig.leftElbowPivot.rotation.set(0, 0, 0)
    if (rig?.rightElbowPivot) rig.rightElbowPivot.rotation.set(0, 0, 0)
    if (rig?.leftWristPivot) rig.leftWristPivot.rotation.set(0, 0, 0)
    if (rig?.rightWristPivot) rig.rightWristPivot.rotation.set(0, 0, 0)
    if (rig?.leftKneePivot) rig.leftKneePivot.rotation.set(0, 0, 0)
    if (rig?.rightKneePivot) rig.rightKneePivot.rotation.set(0, 0, 0)
    if (rig?.leftArmPivot) rig.leftArmPivot.rotation.set(0, 0, 0)
    if (rig?.rightArmPivot) rig.rightArmPivot.rotation.set(0, 0, 0)
    if (rig?.leftLegPivot) rig.leftLegPivot.rotation.set(0, 0, 0)
    if (rig?.rightLegPivot) rig.rightLegPivot.rotation.set(0, 0, 0)
    this._applyRuntimeVisualSettings()
    this._dampLimbs(10)
    if (this.mesh) {
      updateEnemyVisualState(this.mesh, this.state, { stunned: false, slowed: false })
    }
    this._captureAttackStartPose()
  }

  setRepathStagger(slot = 0, slotCount = 1) {
    this._repathSlot = Number.isInteger(slot) ? Math.max(0, slot) : 0
    this._repathSlotCount = Number.isInteger(slotCount) ? Math.max(1, slotCount) : 1
  }

  _getChaseRepathInterval() {
    if (this._repathSlotCount <= 1) {
      return 0.35
    }
    return 0.29 + (this._repathSlot % 8) * 0.0175
  }

  setMaze(maze, options = {}) {
    this.maze = maze || null
    if (options?.config && typeof options.config === 'object') {
      this._configOverrides = { ...options.config }
    }
    const difficulty = options?.difficulty ?? maze?.difficulty ?? null
    this.config = {
      ...getEnemyArchetypeConfig(this.type, difficulty),
      ...(this._configOverrides || {}),
    }
    this.currentPathWaypoints = []
    this.currentPathIndex = 0
    this.targetGridCell = null
    this.repathCooldown = 0
    this._needsImmediateRepath = false
    this._deferredRepathFrames = 0
    this._chaseStuckCount = 0
    this.awareness = 0
    this.resetAttackState()
    this.state = ENEMY_STATES.PATROL

    if (maze) {
      if (options?.spawnCell) {
        this.setGridPosition(options.spawnCell.row, options.spawnCell.col)
      }
      this.patrolRoute = options?.patrolRoute || generateDefaultPatrolRoute(maze, this.getGridCell())
      this.currentPatrolIndex = 0
    }
  }

  setPosition(x, y = 0, z = 0, yaw = undefined) {
    if (this.isDisposed) return
    this.worldPos.x = Number.isFinite(x) ? x : this.worldPos.x
    this.worldPos.y = Number.isFinite(y) ? y : this.worldPos.y
    this.worldPos.z = Number.isFinite(z) ? z : this.worldPos.z

    if (Number.isFinite(yaw)) {
      this.yaw = yaw
    }

    if (this.mesh) {
      this.mesh.position.set(this.worldPos.x, this.worldPos.y, this.worldPos.z)
      this.mesh.rotation.y = this.yaw
    }
  }

  setGridPosition(row, col, options = {}) {
    if (!this.maze) return
    const pos = gridToWorld(row, col, this.maze)
    if (pos) {
      this.setPosition(pos.x, 0, pos.z, options?.yaw)
    }
  }

  setPatrolRoute(route) {
    if (Array.isArray(route) && route.length > 0) {
      this.patrolRoute = [...route]
      this.currentPatrolIndex = 0
      this.currentPathWaypoints = []
      this.currentPathIndex = 0
    }
  }

  /**
   * Coordinates staggered repath scheduling when running under EnemyManager,
   * while allowing urgent/immediate repaths and starvation-capped fallbacks.
   */
  _tryNavigateToCell(targetCell, options = {}) {
    if (!this.maze || !targetCell) return false
    const currentCell = this.getGridCell()
    if (!currentCell) return false

    if (currentCell.row === targetCell.row && currentCell.col === targetCell.col) {
      this._deferredRepathFrames = 0
      const targetWp =
        options?.targetWorldPos ||
        (this.state === ENEMY_STATES.CHASE ? this.lastKnownPlayerPos : null)
      if (
        this.type === ENEMY_TYPES.STALKER &&
        targetWp &&
        Number.isFinite(targetWp.x) &&
        Number.isFinite(targetWp.z)
      ) {
        this.currentPathWaypoints = [{ x: targetWp.x, z: targetWp.z }]
      } else {
        this.currentPathWaypoints = []
      }
      this.currentPathIndex = 0
      this.targetGridCell = targetCell
      return true
    }

    const budget = options?.runtimeOptions?.repathBudget || null
    const urgent = Boolean(options?.urgent)

    if (!urgent && budget) {
      const maxDeferFrames = Math.max(2, Math.min(8, this._repathSlotCount))
      if (budget.remaining > 0) {
        budget.remaining -= 1
        this._deferredRepathFrames = 0
      } else if (this._deferredRepathFrames >= maxDeferFrames) {
        this._deferredRepathFrames = 0
      } else {
        this._deferredRepathFrames += 1
        return false
      }
    } else {
      this._deferredRepathFrames = 0
      if (budget && budget.remaining > 0) {
        budget.remaining -= 1
      }
    }

    return this._navigateToCell(targetCell, currentCell)
  }

  /**
   * Plans a path from current grid cell to destination grid cell using BFS pathfinder.
   */
  _navigateToCell(targetCell, precomputedCurrentCell = null) {
    if (!this.maze || !targetCell) return false
    const currentCell = precomputedCurrentCell || this.getGridCell()
    if (!currentCell) return false

    if (currentCell.row === targetCell.row && currentCell.col === targetCell.col) {
      const targetWp =
        this.state === ENEMY_STATES.CHASE ? this.lastKnownPlayerPos : null
      if (
        this.type === ENEMY_TYPES.STALKER &&
        targetWp &&
        Number.isFinite(targetWp.x) &&
        Number.isFinite(targetWp.z)
      ) {
        this.currentPathWaypoints = [{ x: targetWp.x, z: targetWp.z }]
      } else {
        this.currentPathWaypoints = []
      }
      this.currentPathIndex = 0
      this.targetGridCell = targetCell
      return true
    }

    let pathResult = findShortestPath(this.maze.grid, currentCell, targetCell)
    if (!pathResult.found || pathResult.path.length <= 1) {
      const neighbors = [
        { row: targetCell.row - 1, col: targetCell.col },
        { row: targetCell.row + 1, col: targetCell.col },
        { row: targetCell.row, col: targetCell.col - 1 },
        { row: targetCell.row, col: targetCell.col + 1 },
      ]
      let foundFallback = false
      for (const n of neighbors) {
        if (isCellWalkable(n.row, n.col, this.maze)) {
          const subRes = findShortestPath(this.maze.grid, currentCell, n)
          if (subRes.found && subRes.path.length > 1) {
            pathResult = subRes
            foundFallback = true
            break
          }
        }
      }
      if (!foundFallback || !pathResult.found || pathResult.path.length <= 1) {
        this._failedNavAttempts += 1
        return false
      }
    }
    this._failedNavAttempts = 0

    // Convert cell path (skipping current starting cell) to world coordinates
    const waypoints = []
    for (let i = 1; i < pathResult.path.length; i += 1) {
      const cell = pathResult.path[i]
      const wp = gridToWorld(cell.row, cell.col, this.maze)
      if (wp) {
        waypoints.push(wp)
      }
    }

    this.currentPathWaypoints = waypoints
    this.currentPathIndex = 0
    this.targetGridCell = targetCell
    return true
  }

  /**
   * Evaluates vision and hearing perception against the player.
   */
  _checkPerception(playerContext) {
    if (!playerContext?.playerWorldPos || !this.maze) {
      return {
        canSee: false,
        canHear: false,
        heardCell: null,
        isHidden: false,
        isHidingSpotConcealed: false,
        spotCompromised: false,
        dist: Infinity,
      }
    }

    const isPhantomVeil = Boolean(
      playerContext.phantomVeilActive ||
        (playerContext.activeEffects?.phantomVeilRemainingMs || 0) > 0
    )
    const hidingSpot = playerContext.hidingSpot
    const px = playerContext.playerWorldPos.x
    const py = Number.isFinite(playerContext.playerWorldPos.y)
      ? playerContext.playerWorldPos.y
      : 0
    const pz = playerContext.playerWorldPos.z
    const ex = this.worldPos.x
    const ey = Number.isFinite(this.worldPos.y) ? this.worldPos.y : 0
    const ez = this.worldPos.z

    const dx = px - ex
    const dz = pz - ez
    const dist = Math.hypot(dx, dz)
    const verticalDelta = py - ey
    const spotVerticalElevation = Math.max(
      py,
      Boolean(hidingSpot?.active) && Number.isFinite(hidingSpot?.verticalElevation)
        ? hidingSpot.verticalElevation
        : 0
    )
    const effectiveVerticalSeparation = spotVerticalElevation - ey
    // Vertical concealment from an elevated platform only applies when the player is
    // actively concealed on the platform and the enemy is positioned significantly below it.
    const isElevatedAboveEnemy =
      Boolean(hidingSpot?.active) && effectiveVerticalSeparation >= 1.15

    const isInVisionConeAndLOS = () => {
      if (dist > this.config.visionRange) return false
      if (dist <= 1e-5) {
        return checkLineOfSight(this.worldPos, playerContext.playerWorldPos, this.maze)
      }
      const forwardX = -Math.sin(this.yaw)
      const forwardZ = -Math.cos(this.yaw)
      const toPx = dx / dist
      const toPz = dz / dist
      const dot = forwardX * toPx + forwardZ * toPz
      const minDot = Math.cos(this.config.visionFov / 2)
      return (
        dot >= minDot &&
        checkLineOfSight(this.worldPos, playerContext.playerWorldPos, this.maze)
      )
    }

    const noiseDamping =
      !isPhantomVeil &&
      hidingSpot?.active &&
      Number.isFinite(hidingSpot.noiseDamping)
        ? Math.max(0.1, hidingSpot.noiseDamping)
        : 1.0

    // Check hearing first (enemies can still hear relevant sounds while player is hidden,
    // attenuated by hiding spot enclosure damping)
    let canHear = false
    let heardCell = null

    if (playerContext.soundEvent?.position) {
      const sPos = playerContext.soundEvent.position
      const sDist = Math.hypot(sPos.x - ex, sPos.z - ez)
      const baseRange = Number.isFinite(playerContext.soundEvent.range)
        ? playerContext.soundEvent.range
        : this.config.hearingWalkRange
      const sRange = baseRange * noiseDamping
      if (sDist <= sRange) {
        canHear = true
        heardCell =
          playerContext.soundEvent.cell ||
          worldToGrid(sPos.x, sPos.z, this.maze)
      }
    }

    const isSprinting = Boolean(playerContext.playerMotion?.isSprinting)
    const isMoving = Boolean(playerContext.playerMotion?.moved)

    if (!canHear) {
      if (isSprinting && dist <= this.config.hearingSprintRange * noiseDamping) {
        canHear = true
        heardCell =
          playerContext.playerGridCell ||
          worldToGrid(px, pz, this.maze)
      } else if (isMoving && dist <= this.config.hearingWalkRange * noiseDamping) {
        canHear = true
        heardCell =
          playerContext.playerGridCell ||
          worldToGrid(px, pz, this.maze)
      }
    }

    // Evaluate hiding spot concealment & compromise states
    let spotCompromised = false
    if (!isPhantomVeil && hidingSpot?.active) {
      const spottedOrTimedOut = Boolean(
        hidingSpot.compromised ||
          hidingSpot.spottedEntering ||
          (hidingSpot.exposure ?? 0) >= 1.0
      )
      const flashlightDetected = Boolean(
        hidingSpot.flashlightExposed &&
          dist <= (hidingSpot.flashlightDetectRange ?? 8.0) &&
          checkLineOfSight(this.worldPos, playerContext.playerWorldPos, this.maze)
      )
      // Ground-level enemies standing below a high elevated platform (y = 1.88m) cannot
      // discover the crouched player through the solid steel deck via ground proximity alone.
      const closeDiscoveryDetected = Boolean(
        !isElevatedAboveEnemy &&
          (hidingSpot.closeDiscoveryRadius || 0) > 0 &&
          dist <= hidingSpot.closeDiscoveryRadius &&
          checkLineOfSight(this.worldPos, playerContext.playerWorldPos, this.maze)
      )
      // If an enemy is elevated to where the open-top platform no longer provides vertical
      // separation (effectiveVerticalSeparation < 1.15m), a direct vision-cone sightline
      // detects the player on the platform deck.
      const elevatedSightlineDetected = Boolean(
        !isElevatedAboveEnemy &&
          (hidingSpot.verticalElevation || 0) >= 1.45 &&
          isInVisionConeAndLOS()
      )
      spotCompromised =
        spottedOrTimedOut ||
        flashlightDetected ||
        closeDiscoveryDetected ||
        elevatedSightlineDetected
    }

    const isHidden = Boolean(
      isPhantomVeil ||
        playerContext.playerHidden ||
        playerContext.isHidden ||
        (hidingSpot?.active && !spotCompromised)
    )
    const isHidingSpotConcealed = Boolean(
      !isPhantomVeil && hidingSpot?.active && !spotCompromised && isHidden
    )

    // Check vision (blocked when player is concealed by Phantom Veil, protected sequence, or intact hiding spot)
    let canSee = false
    if (!isHidden) {
      // Ground-level close-proximity omnidirectional sense does not pierce a 1.88m overhead deck
      // when the enemy's back is turned unless the hiding spot was compromised or the player is at ground level.
      const canOmniSenseClose =
        (dist <= this.config.closeProximityRange && verticalDelta < 1.15) ||
        spotCompromised
      if (canOmniSenseClose) {
        canSee = checkLineOfSight(this.worldPos, playerContext.playerWorldPos, this.maze)
      } else if (isInVisionConeAndLOS()) {
        canSee = true
      }
    }

    return {
      canSee,
      canHear,
      heardCell,
      isHidden,
      isHidingSpotConcealed,
      spotCompromised,
      isElevatedAboveEnemy,
      verticalDelta,
      dist,
    }
  }

  /**
   * Advances position towards current target waypoint, rotating smoothly and avoiding walls.
   */
  _moveAlongPath(speed, delta) {
    if (this.currentPathIndex >= this.currentPathWaypoints.length) {
      this._needsImmediateRepath = true
      return { arrived: true, moved: false }
    }

    let targetWp = this.currentPathWaypoints[this.currentPathIndex]
    let dx = targetWp.x - this.worldPos.x
    let dz = targetWp.z - this.worldPos.z
    let dist = Math.hypot(dx, dz)

    const isIntermediateWp = this.currentPathIndex < this.currentPathWaypoints.length - 1
    const wpThreshold = isIntermediateWp ? 0.45 : 0.32

    if (dist < wpThreshold) {
      this.currentPathIndex += 1
      if (this.currentPathIndex >= this.currentPathWaypoints.length) {
        this._needsImmediateRepath = true
        return { arrived: true, moved: false }
      }
      targetWp = this.currentPathWaypoints[this.currentPathIndex]
      dx = targetWp.x - this.worldPos.x
      dz = targetWp.z - this.worldPos.z
      dist = Math.hypot(dx, dz)
    } else if (isIntermediateWp && dist < 0.85) {
      const nextWp = this.currentPathWaypoints[this.currentPathIndex + 1]
      if (nextWp && checkLineOfSight(this.worldPos, nextWp, this.maze)) {
        this.currentPathIndex += 1
        targetWp = nextWp
        dx = targetWp.x - this.worldPos.x
        dz = targetWp.z - this.worldPos.z
        dist = Math.hypot(dx, dz)
      }
    }

    const stepDist = Math.min(dist, speed * delta)
    const dirX = dx / Math.max(1e-5, dist)
    const dirZ = dz / Math.max(1e-5, dist)

    // Target yaw
    const targetYaw = Math.atan2(-dirX, -dirZ)
    let diff = targetYaw - this.yaw
    while (diff > Math.PI) diff -= Math.PI * 2
    while (diff < -Math.PI) diff += Math.PI * 2
    const turnAlpha = 1 - Math.exp(-this.config.turnSpeed * delta)
    this.yaw += diff * turnAlpha

    // Move forward with authoritative grid collision check
    let rawNextX = this.worldPos.x + dirX * stepDist
    let rawNextZ = this.worldPos.z + dirZ * stepDist

    let col = resolveGridCollision(rawNextX, rawNextZ, this.maze, {
      radius: this.config.radius,
    })

    let actualMoveDist = Math.hypot(col.x - this.worldPos.x, col.z - this.worldPos.z)

    // Tangential sliding assistance when blocked by corner or obstacle
    if (actualMoveDist < stepDist * 0.25 && stepDist > 0.01) {
      const tanX1 = -dirZ
      const tanZ1 = dirX
      const tanX2 = dirZ
      const tanZ2 = -dirX

      const dot1 = tanX1 * (targetWp.x - this.worldPos.x) + tanZ1 * (targetWp.z - this.worldPos.z)
      const dot2 = tanX2 * (targetWp.x - this.worldPos.x) + tanZ2 * (targetWp.z - this.worldPos.z)
      const [bestTanX, bestTanZ] = dot1 >= dot2 ? [tanX1, tanZ1] : [tanX2, tanZ2]
      const [altTanX, altTanZ] = dot1 >= dot2 ? [tanX2, tanZ2] : [tanX1, tanZ1]

      const slideNextX = this.worldPos.x + bestTanX * (stepDist * 0.75)
      const slideNextZ = this.worldPos.z + bestTanZ * (stepDist * 0.75)
      const slideCol = resolveGridCollision(slideNextX, slideNextZ, this.maze, {
        radius: this.config.radius,
      })
      const slideDist = Math.hypot(slideCol.x - this.worldPos.x, slideCol.z - this.worldPos.z)
      if (slideDist > actualMoveDist) {
        col = slideCol
        actualMoveDist = slideDist
      } else {
        const altNextX = this.worldPos.x + altTanX * (stepDist * 0.75)
        const altNextZ = this.worldPos.z + altTanZ * (stepDist * 0.75)
        const altCol = resolveGridCollision(altNextX, altNextZ, this.maze, {
          radius: this.config.radius,
        })
        const altDist = Math.hypot(altCol.x - this.worldPos.x, altCol.z - this.worldPos.z)
        if (altDist > actualMoveDist) {
          col = altCol
          actualMoveDist = altDist
        }
      }
    }

    this.worldPos.x = col.x
    this.worldPos.z = col.z

    if (this.mesh) {
      this.mesh.position.x = this.worldPos.x
      this.mesh.position.z = this.worldPos.z
      this.mesh.rotation.y = this.yaw
    }

    // Articulate limbs during locomotion (damped across state transitions when delta > 0)
    if (actualMoveDist > 1e-4) {
      this.stridePhase = (this.stridePhase + (actualMoveDist / 1.5) * (Math.PI * 2)) % (Math.PI * 2)
      this._animateLimbs(this.stridePhase, speed > 4 ? 0.7 : 0.45, delta)
    } else {
      this._dampLimbs(delta)
    }

    return { arrived: false, moved: actualMoveDist > 1e-4 }
  }

  _updatePhantomSpectralEffects(isChase = false, isAlert = false, delta = 0) {
    const rig = this.mesh?.userData?.rig
    if (!rig) return

    const motionScale = this._reducedMotion ? 0.3 : 1.0
    if (delta > 0) {
      this._spectralTime += delta * motionScale
    }
    const amp = (isChase ? 0.075 : isAlert ? 0.055 : 0.042) * motionScale
    const phase = this.hoverPhase

    if (rig.shroudPivot) {
      const sx = 1 + Math.sin(phase * 2.15) * amp
      const sy = 1 + Math.cos(phase * 1.55) * (amp * 0.6)
      const sz = 1 - Math.sin(phase * 2.15) * amp
      rig.shroudPivot.scale.set(sx, sy, sz)
      rig.shroudPivot.rotation.z = Math.sin(phase * 1.35) * (isChase ? 0.07 : 0.045) * motionScale
    }

    if (rig.particleUniforms) {
      rig.particleUniforms.uTime.value = this._spectralTime
      rig.particleUniforms.uMotionScale.value = motionScale
      rig.particleUniforms.uAlertBoost.value = isChase ? 1.0 : isAlert ? 0.45 : 0.0
    }

    if (rig.particleInner) {
      rig.particleInner.visible = Boolean(this._particlesEnabled)
      if (this._particlesEnabled) {
        rig.particleInner.rotation.y = phase * (isChase ? 2.05 : 1.35) * motionScale
        rig.particleInner.position.y = Math.sin(phase * 1.75) * (isChase ? 0.07 : 0.045) * motionScale
      }
    }

    if (rig.particleOuter) {
      rig.particleOuter.visible = Boolean(this._particlesEnabled)
      if (this._particlesEnabled) {
        rig.particleOuter.rotation.y = -phase * (isChase ? 1.15 : 0.72) * motionScale
        rig.particleOuter.rotation.x = Math.sin(phase * 0.8) * 0.05 * motionScale
        rig.particleOuter.position.y = Math.cos(phase * 1.2) * (isChase ? 0.07 : 0.05) * motionScale
      }
    }
  }

  _animateLimbs(phase, amplitude, delta = null) {
    if (this._skipFarVisualArticulation) return
    const rig = this.mesh?.userData?.rig
    if (!rig) return
    const motionScale = this._reducedMotion ? 0.35 : 1.0
    const hasDelta = Number.isFinite(delta) && delta > 0
    const blend = hasDelta ? 1 - Math.exp(-12 * delta) : 1
    const step = (current, target) => (hasDelta ? current + (target - current) * blend : target)

    if (this.type === ENEMY_TYPES.STALKER) {
      const sinP = Math.sin(phase)
      const cosP = Math.cos(phase)
      const isChase = this.state === ENEMY_STATES.CHASE
      const isAlert =
        this.state === ENEMY_STATES.INVESTIGATE || this.state === ENEMY_STATES.SEARCH
      const hipY = rig.restPose?.hipHeight ?? 1.08

      // Spectral hover float & forward lean (-Z convention: rx < 0 leans forward)
      if (rig.upperBodyPivot) {
        const targetY =
          hipY +
          Math.sin(this.hoverPhase * (isChase ? 2.4 : 1.25)) *
            (isChase ? 0.042 : 0.028) *
            motionScale
        rig.upperBodyPivot.position.y = step(rig.upperBodyPivot.position.y, targetY)
        rig.upperBodyPivot.rotation.x = step(
          rig.upperBodyPivot.rotation.x,
          isChase ? -0.3 : isAlert ? -0.22 : -0.14
        )
        rig.upperBodyPivot.rotation.y = step(rig.upperBodyPivot.rotation.y, 0)
        rig.upperBodyPivot.rotation.z = step(
          rig.upperBodyPivot.rotation.z,
          Math.sin(phase * 0.5) * (isChase ? 0.055 : 0.032) * motionScale
        )
      }

      if (rig.neckPivot) {
        rig.neckPivot.rotation.x = step(
          rig.neckPivot.rotation.x,
          isChase ? -0.16 : isAlert ? -0.2 : -0.12
        )
        rig.neckPivot.rotation.z = step(
          rig.neckPivot.rotation.z,
          Math.sin(this.hoverPhase * 0.7) * 0.07 * motionScale
        )
      }
      if (rig.headPivot) {
        rig.headPivot.rotation.x = step(
          rig.headPivot.rotation.x,
          isChase ? 0.18 : isAlert ? 0.12 : 0.08
        )
        rig.headPivot.rotation.z = step(
          rig.headPivot.rotation.z,
          Math.sin(this.hoverPhase * (isChase ? 2.6 : 0.95) + 0.7) *
            (isChase ? 0.08 : 0.12) *
            motionScale
        )
      }

      // Dissolving lower mist & shredded robes trail cleanly behind forward glide (-Z front => rx < 0 trails +Z)
      const trailX = isChase ? -0.32 : isAlert ? -0.24 : -0.2
      if (rig.leftLegPivot) {
        rig.leftLegPivot.rotation.x = step(
          rig.leftLegPivot.rotation.x,
          trailX + sinP * (amplitude * 0.26)
        )
        rig.leftLegPivot.rotation.z = step(
          rig.leftLegPivot.rotation.z,
          Math.cos(this.hoverPhase * 1.1) * 0.06 * motionScale
        )
      }
      if (rig.rightLegPivot) {
        rig.rightLegPivot.rotation.x = step(
          rig.rightLegPivot.rotation.x,
          trailX - sinP * (amplitude * 0.3)
        )
        rig.rightLegPivot.rotation.z = step(
          rig.rightLegPivot.rotation.z,
          -Math.cos(this.hoverPhase * 1.1) * 0.06 * motionScale
        )
      }
      if (rig.lowerRobePivot) {
        rig.lowerRobePivot.rotation.x = step(
          rig.lowerRobePivot.rotation.x,
          isChase ? -0.2 : isAlert ? -0.14 : -0.1
        )
        rig.lowerRobePivot.rotation.z = step(rig.lowerRobePivot.rotation.z, -sinP * 0.06)
      }

      // Long thin clawed arms reach forward (+rx) when chasing/investigating, with subtle independent wrist motion
      if (isChase) {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, 0.76 + sinP * 0.22)
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.08)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, 0.84 - sinP * 0.24)
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.08)
        }
        if (rig.leftElbowPivot) {
          rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.42 + cosP * 0.12)
        }
        if (rig.rightElbowPivot) {
          rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.46 - cosP * 0.1)
        }
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(
            rig.leftWristPivot.rotation.x,
            0.24 + Math.sin(phase * 1.15 + 0.35) * 0.09 * motionScale
          )
          rig.leftWristPivot.rotation.z = step(
            rig.leftWristPivot.rotation.z,
            Math.cos(this.hoverPhase * 1.45) * 0.065 * motionScale
          )
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(
            rig.rightWristPivot.rotation.x,
            0.28 - Math.cos(phase * 1.25 + 0.8) * 0.1 * motionScale
          )
          rig.rightWristPivot.rotation.z = step(
            rig.rightWristPivot.rotation.z,
            -Math.sin(this.hoverPhase * 1.6 + 0.5) * 0.07 * motionScale
          )
        }
      } else if (isAlert) {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, 0.34 - sinP * 0.15)
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.06)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, 0.38 + sinP * 0.17)
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.06)
        }
        if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.56)
        if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.62)
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(
            rig.leftWristPivot.rotation.x,
            0.18 + Math.sin(phase + 0.4) * 0.065 * motionScale
          )
          rig.leftWristPivot.rotation.z = step(
            rig.leftWristPivot.rotation.z,
            Math.cos(this.hoverPhase * 1.2) * 0.055 * motionScale
          )
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(
            rig.rightWristPivot.rotation.x,
            0.22 - Math.cos(phase + 0.9) * 0.07 * motionScale
          )
          rig.rightWristPivot.rotation.z = step(
            rig.rightWristPivot.rotation.z,
            -Math.sin(this.hoverPhase * 1.35 + 0.4) * 0.055 * motionScale
          )
        }
      } else {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, -0.06 + sinP * 0.16)
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.06)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, -0.03 - sinP * 0.18)
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.06)
        }
        if (rig.leftElbowPivot) {
          rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.34 + cosP * 0.08)
        }
        if (rig.rightElbowPivot) {
          rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.38 - cosP * 0.09)
        }
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(
            rig.leftWristPivot.rotation.x,
            -0.14 + Math.sin(phase + 0.25) * 0.06 * motionScale
          )
          rig.leftWristPivot.rotation.z = step(
            rig.leftWristPivot.rotation.z,
            Math.cos(this.hoverPhase * 1.05) * 0.048 * motionScale
          )
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(
            rig.rightWristPivot.rotation.x,
            -0.18 - Math.cos(phase + 0.75) * 0.07 * motionScale
          )
          rig.rightWristPivot.rotation.z = step(
            rig.rightWristPivot.rotation.z,
            -Math.sin(this.hoverPhase * 1.2 + 0.5) * 0.052 * motionScale
          )
        }
      }
      return
    }

    if (this.type === ENEMY_TYPES.HUNTER) {
      const sinP = Math.sin(phase)
      const cosP = Math.cos(phase)
      const isChase = this.state === ENEMY_STATES.CHASE
      const isAlert =
        this.state === ENEMY_STATES.INVESTIGATE || this.state === ENEMY_STATES.SEARCH
      const hipY = rig.restPose?.hipHeight ?? 0.948

      // Broken asymmetrical undead limp with anatomically backward knee flexion (knee rx <= 0)
      if (rig.leftLegPivot) {
        rig.leftLegPivot.rotation.x = step(
          rig.leftLegPivot.rotation.x,
          sinP * (amplitude * 0.66) - 0.06
        )
        rig.leftLegPivot.rotation.z = step(rig.leftLegPivot.rotation.z, -0.045)
      }
      if (rig.rightLegPivot) {
        rig.rightLegPivot.rotation.x = step(
          rig.rightLegPivot.rotation.x,
          -sinP * (amplitude * 1.06) + 0.04
        )
        rig.rightLegPivot.rotation.z = step(rig.rightLegPivot.rotation.z, 0.03)
      }
      if (rig.leftKneePivot) {
        rig.leftKneePivot.rotation.x = step(
          rig.leftKneePivot.rotation.x,
          -Math.max(0.08, cosP * 0.22 + 0.22)
        )
      }
      if (rig.rightKneePivot) {
        rig.rightKneePivot.rotation.x = step(
          rig.rightKneePivot.rotation.x,
          -Math.max(0.06, -cosP * (isChase ? 0.56 : 0.44) + 0.16)
        )
      }

      // Forward-hunched twisted scoliotic posture & uneven shoulder roll (-Z: torso rx < 0)
      if (rig.upperBodyPivot) {
        const targetY =
          hipY - Math.max(0, Math.sin(phase + 0.6)) * (isChase ? 0.028 : 0.018)
        rig.upperBodyPivot.position.y = step(rig.upperBodyPivot.position.y, targetY)
        rig.upperBodyPivot.rotation.x = step(
          rig.upperBodyPivot.rotation.x,
          isChase ? -0.34 : isAlert ? -0.24 : -0.15
        )
        rig.upperBodyPivot.rotation.y = step(
          rig.upperBodyPivot.rotation.y,
          0.05 + cosP * (isChase ? 0.09 : 0.06)
        )
        rig.upperBodyPivot.rotation.z = step(
          rig.upperBodyPivot.rotation.z,
          -0.06 + sinP * (isChase ? 0.06 : 0.045)
        )
      }

      // Forward-craned crooked neck & upward counter-pitched gaze (preserve headPivot.rotation.y)
      if (rig.neckPivot) {
        rig.neckPivot.rotation.x = step(
          rig.neckPivot.rotation.x,
          isChase ? -0.14 : isAlert ? -0.18 : -0.12
        )
        rig.neckPivot.rotation.z = step(
          rig.neckPivot.rotation.z,
          0.085 + Math.sin(this.hoverPhase * 0.85) * 0.04 * motionScale
        )
      }
      if (rig.headPivot) {
        rig.headPivot.rotation.x = step(
          rig.headPivot.rotation.x,
          isChase ? 0.22 : isAlert ? 0.15 : 0.1
        )
        rig.headPivot.rotation.z = step(
          rig.headPivot.rotation.z,
          -0.11 + Math.sin(this.hoverPhase * 1.15) * 0.065 * motionScale
        )
      }

      // Damaged arms reaching forward (+rx) & crooked elbows flexing forward (+rx)
      if (isChase) {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, 0.74 + sinP * 0.26)
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.06)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, 0.88 - sinP * 0.28)
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.08)
        }
        if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.52 + cosP * 0.14)
        if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.38 - cosP * 0.14)
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(rig.leftWristPivot.rotation.x, 0.26)
          rig.leftWristPivot.rotation.z = step(rig.leftWristPivot.rotation.z, 0)
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(rig.rightWristPivot.rotation.x, 0.22)
          rig.rightWristPivot.rotation.z = step(rig.rightWristPivot.rotation.z, 0)
        }
      } else if (isAlert) {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, 0.24 + sinP * 0.18)
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.07)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, 0.44 - sinP * 0.18)
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.06)
        }
        if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.48)
        if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.72)
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(rig.leftWristPivot.rotation.x, 0.14)
          rig.leftWristPivot.rotation.z = step(rig.leftWristPivot.rotation.z, 0)
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(rig.rightWristPivot.rotation.x, 0.22)
          rig.rightWristPivot.rotation.z = step(rig.rightWristPivot.rotation.z, 0)
        }
      } else {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(
            rig.leftArmPivot.rotation.x,
            -0.04 + sinP * (amplitude * 0.52)
          )
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.07)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(
            rig.rightArmPivot.rotation.x,
            0.14 - sinP * (amplitude * 0.72)
          )
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.06)
        }
        if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.26 + cosP * 0.1)
        if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.62 - cosP * 0.12)
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(rig.leftWristPivot.rotation.x, -0.14)
          rig.leftWristPivot.rotation.z = step(rig.leftWristPivot.rotation.z, 0)
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(rig.rightWristPivot.rotation.x, 0.16)
          rig.rightWristPivot.rotation.z = step(rig.rightWristPivot.rotation.z, 0)
        }
      }
      return
    }

    if (this.type === ENEMY_TYPES.BRUTE) {
      const sinP = Math.sin(phase)
      const cosP = Math.cos(phase)
      const isChase = this.state === ENEMY_STATES.CHASE
      const isAlert =
        this.state === ENEMY_STATES.INVESTIGATE || this.state === ENEMY_STATES.SEARCH
      const hipY = rig.restPose?.hipHeight ?? 1.05

      // Tall looming forward apparition glide (-Z: torso/neck rx < 0, head rx > 0)
      if (rig.upperBodyPivot) {
        const targetY =
          hipY +
          Math.sin(this.hoverPhase * (isChase ? 2.2 : 1.35)) *
            (isChase ? 0.048 : 0.032) *
            motionScale
        rig.upperBodyPivot.position.y = step(rig.upperBodyPivot.position.y, targetY)
        rig.upperBodyPivot.rotation.x = step(
          rig.upperBodyPivot.rotation.x,
          isChase ? -0.26 : isAlert ? -0.19 : -0.11
        )
        rig.upperBodyPivot.rotation.y = step(
          rig.upperBodyPivot.rotation.y,
          cosP * (isChase ? 0.075 : 0.045)
        )
        rig.upperBodyPivot.rotation.z = step(
          rig.upperBodyPivot.rotation.z,
          0.035 + sinP * (isChase ? 0.055 : 0.035) * motionScale
        )
      }

      if (rig.neckPivot) {
        rig.neckPivot.rotation.x = step(
          rig.neckPivot.rotation.x,
          isChase ? -0.22 : isAlert ? -0.2 : -0.16
        )
        rig.neckPivot.rotation.z = step(
          rig.neckPivot.rotation.z,
          -0.095 + Math.sin(this.hoverPhase * 0.9) * 0.04 * motionScale
        )
      }
      if (rig.headPivot) {
        rig.headPivot.rotation.x = step(
          rig.headPivot.rotation.x,
          isChase ? 0.2 : isAlert ? 0.14 : 0.1
        )
        rig.headPivot.rotation.z = step(
          rig.headPivot.rotation.z,
          0.135 + Math.sin(this.hoverPhase * 1.3 + 0.4) * 0.08 * motionScale
        )
      }

      // Hyper-elongated trailing shadow legs drifting backward (+Z => rx < 0)
      const legTrail = isChase ? -0.34 : isAlert ? -0.26 : -0.22
      if (rig.leftLegPivot) {
        rig.leftLegPivot.rotation.x = step(
          rig.leftLegPivot.rotation.x,
          legTrail + sinP * (amplitude * 0.32)
        )
        rig.leftLegPivot.rotation.z = step(rig.leftLegPivot.rotation.z, -0.04 + cosP * 0.035)
      }
      if (rig.rightLegPivot) {
        rig.rightLegPivot.rotation.x = step(
          rig.rightLegPivot.rotation.x,
          legTrail - sinP * (amplitude * 0.38)
        )
        rig.rightLegPivot.rotation.z = step(rig.rightLegPivot.rotation.z, 0.035 - cosP * 0.035)
      }

      // Elongated arms reaching forward (+rx) & flexing elbows forward (+rx)
      if (isChase) {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, 0.74 + sinP * 0.22)
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.1)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, 0.78 - sinP * 0.2)
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.1)
        }
        if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.38 + cosP * 0.1)
        if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.42 - cosP * 0.1)
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(rig.leftWristPivot.rotation.x, 0.22)
          rig.leftWristPivot.rotation.z = step(rig.leftWristPivot.rotation.z, 0)
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(rig.rightWristPivot.rotation.x, 0.26)
          rig.rightWristPivot.rotation.z = step(rig.rightWristPivot.rotation.z, 0)
        }
      } else if (isAlert) {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, 0.34 - sinP * 0.15)
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.08)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, 0.38 + sinP * 0.16)
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.09)
        }
        if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.48)
        if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.52)
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(rig.leftWristPivot.rotation.x, 0.14)
          rig.leftWristPivot.rotation.z = step(rig.leftWristPivot.rotation.z, 0)
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(rig.rightWristPivot.rotation.x, 0.18)
          rig.rightWristPivot.rotation.z = step(rig.rightWristPivot.rotation.z, 0)
        }
      } else {
        if (rig.leftArmPivot) {
          rig.leftArmPivot.rotation.x = step(
            rig.leftArmPivot.rotation.x,
            -0.05 + sinP * (amplitude * 0.4)
          )
          rig.leftArmPivot.rotation.z = step(rig.leftArmPivot.rotation.z, -0.08)
        }
        if (rig.rightArmPivot) {
          rig.rightArmPivot.rotation.x = step(
            rig.rightArmPivot.rotation.x,
            -0.03 - sinP * (amplitude * 0.44)
          )
          rig.rightArmPivot.rotation.z = step(rig.rightArmPivot.rotation.z, 0.09)
        }
        if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = step(rig.leftElbowPivot.rotation.x, 0.32 + cosP * 0.08)
        if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = step(rig.rightElbowPivot.rotation.x, 0.36 - cosP * 0.08)
        if (rig.leftWristPivot) {
          rig.leftWristPivot.rotation.x = step(rig.leftWristPivot.rotation.x, -0.14)
          rig.leftWristPivot.rotation.z = step(rig.leftWristPivot.rotation.z, 0)
        }
        if (rig.rightWristPivot) {
          rig.rightWristPivot.rotation.x = step(rig.rightWristPivot.rotation.x, -0.16)
          rig.rightWristPivot.rotation.z = step(rig.rightWristPivot.rotation.z, 0)
        }
      }
      return
    }

    const sinP = Math.sin(phase)
    if (rig.leftLegPivot) rig.leftLegPivot.rotation.x = step(rig.leftLegPivot.rotation.x, sinP * amplitude)
    if (rig.rightLegPivot) rig.rightLegPivot.rotation.x = step(rig.rightLegPivot.rotation.x, -sinP * amplitude)
    if (rig.leftArmPivot) rig.leftArmPivot.rotation.x = step(rig.leftArmPivot.rotation.x, -sinP * (amplitude * 0.8) + 0.15)
    if (rig.rightArmPivot) rig.rightArmPivot.rotation.x = step(rig.rightArmPivot.rotation.x, sinP * (amplitude * 0.8) + 0.15)
  }

  _dampLimbs(delta) {
    if (this._skipFarVisualArticulation) return
    const rig = this.mesh?.userData?.rig
    if (!rig) return
    const decay = Math.exp(-12 * delta)
    const blend = 1 - Math.exp(-8 * delta)
    const motionScale = this._reducedMotion ? 0.35 : 1.0

    if (this.type === ENEMY_TYPES.STALKER) {
      const hipY = rig.restPose?.hipHeight ?? 1.08
      const idleWave = Math.sin(this.hoverPhase * 1.1)

      if (rig.upperBodyPivot) {
        const targetY = hipY + idleWave * 0.028 * motionScale
        rig.upperBodyPivot.position.y += (targetY - rig.upperBodyPivot.position.y) * blend
        rig.upperBodyPivot.rotation.x += (-0.08 - rig.upperBodyPivot.rotation.x) * blend
        rig.upperBodyPivot.rotation.y += (0 - rig.upperBodyPivot.rotation.y) * blend
        rig.upperBodyPivot.rotation.z +=
          (Math.sin(this.hoverPhase * 0.5) * 0.025 * motionScale - rig.upperBodyPivot.rotation.z) *
          blend
      }
      if (rig.lowerRobePivot) {
        rig.lowerRobePivot.rotation.x += (-0.06 - rig.lowerRobePivot.rotation.x) * blend
        rig.lowerRobePivot.rotation.z *= decay
      }
      if (rig.neckPivot) {
        rig.neckPivot.rotation.x += (-0.1 - rig.neckPivot.rotation.x) * blend
        rig.neckPivot.rotation.z +=
          (Math.sin(this.hoverPhase * 0.6) * 0.08 * motionScale - rig.neckPivot.rotation.z) * blend
      }
      if (rig.headPivot) {
        rig.headPivot.rotation.x +=
          (0.06 + Math.sin(this.hoverPhase * 0.8) * 0.03 * motionScale - rig.headPivot.rotation.x) *
          blend
        rig.headPivot.rotation.z +=
          (Math.sin(this.hoverPhase * 1.05 + 0.6) * 0.11 * motionScale - rig.headPivot.rotation.z) *
          blend
        if (this.state === ENEMY_STATES.IDLE) {
          rig.headPivot.rotation.y +=
            (Math.sin(this.hoverPhase * 0.45) * 0.14 * motionScale - rig.headPivot.rotation.y) *
            blend
        } else if (this.state !== ENEMY_STATES.SEARCH) {
          rig.headPivot.rotation.y += (0 - rig.headPivot.rotation.y) * blend
        }
      }
      if (rig.leftLegPivot) {
        rig.leftLegPivot.rotation.x +=
          (-0.04 + idleWave * 0.05 * motionScale - rig.leftLegPivot.rotation.x) * blend
        rig.leftLegPivot.rotation.z *= decay
      }
      if (rig.rightLegPivot) {
        rig.rightLegPivot.rotation.x +=
          (-0.04 - idleWave * 0.05 * motionScale - rig.rightLegPivot.rotation.x) * blend
        rig.rightLegPivot.rotation.z *= decay
      }
      const targetArmX = 0.08 + Math.sin(this.hoverPhase * 0.8) * 0.04 * motionScale
      if (rig.leftArmPivot) {
        rig.leftArmPivot.rotation.x += (targetArmX - rig.leftArmPivot.rotation.x) * blend
        rig.leftArmPivot.rotation.z += (-0.06 - rig.leftArmPivot.rotation.z) * blend
      }
      if (rig.rightArmPivot) {
        rig.rightArmPivot.rotation.x += (targetArmX - rig.rightArmPivot.rotation.x) * blend
        rig.rightArmPivot.rotation.z += (0.06 - rig.rightArmPivot.rotation.z) * blend
      }
      if (rig.leftElbowPivot) {
        rig.leftElbowPivot.rotation.x += (0.36 - rig.leftElbowPivot.rotation.x) * blend
      }
      if (rig.rightElbowPivot) {
        rig.rightElbowPivot.rotation.x += (0.38 - rig.rightElbowPivot.rotation.x) * blend
      }
      if (rig.leftWristPivot) {
        const lWrTargetX = -0.16 + Math.sin(this.hoverPhase * 1.3 + 0.4) * 0.055 * motionScale
        const lWrTargetZ = Math.cos(this.hoverPhase * 0.95) * 0.048 * motionScale
        rig.leftWristPivot.rotation.x += (lWrTargetX - rig.leftWristPivot.rotation.x) * blend
        rig.leftWristPivot.rotation.z += (lWrTargetZ - rig.leftWristPivot.rotation.z) * blend
      }
      if (rig.rightWristPivot) {
        const rWrTargetX = -0.2 + Math.cos(this.hoverPhase * 1.55 + 1.1) * 0.065 * motionScale
        const rWrTargetZ = -Math.sin(this.hoverPhase * 1.15 + 0.6) * 0.055 * motionScale
        rig.rightWristPivot.rotation.x += (rWrTargetX - rig.rightWristPivot.rotation.x) * blend
        rig.rightWristPivot.rotation.z += (rWrTargetZ - rig.rightWristPivot.rotation.z) * blend
      }
      return
    }

    if (this.type === ENEMY_TYPES.HUNTER) {
      const hipY = rig.restPose?.hipHeight ?? 0.948
      const twitch = Math.sin(this.hoverPhase * 1.15) * motionScale

      if (rig.upperBodyPivot) {
        const targetY = hipY + Math.sin(this.hoverPhase * 0.7) * 0.008 * motionScale
        rig.upperBodyPivot.position.y += (targetY - rig.upperBodyPivot.position.y) * blend
        rig.upperBodyPivot.rotation.x += (-0.14 - rig.upperBodyPivot.rotation.x) * blend
        rig.upperBodyPivot.rotation.y += (0.05 - rig.upperBodyPivot.rotation.y) * blend
        rig.upperBodyPivot.rotation.z +=
          (-0.055 + Math.sin(this.hoverPhase * 0.65) * 0.015 * motionScale - rig.upperBodyPivot.rotation.z) *
          blend
      }
      if (rig.neckPivot) {
        rig.neckPivot.rotation.x += (-0.12 - rig.neckPivot.rotation.x) * blend
        rig.neckPivot.rotation.z += (0.085 - rig.neckPivot.rotation.z) * blend
      }
      if (rig.headPivot) {
        rig.headPivot.rotation.x += (0.1 + twitch * 0.03 - rig.headPivot.rotation.x) * blend
        rig.headPivot.rotation.z +=
          (-0.11 + Math.sin(this.hoverPhase * 0.75 + 0.5) * 0.05 * motionScale - rig.headPivot.rotation.z) *
          blend
        if (this.state === ENEMY_STATES.IDLE) {
          rig.headPivot.rotation.y +=
            (Math.sin(this.hoverPhase * 0.52) * 0.18 * motionScale - rig.headPivot.rotation.y) *
            blend
        } else if (this.state !== ENEMY_STATES.SEARCH) {
          rig.headPivot.rotation.y += (0 - rig.headPivot.rotation.y) * blend
        }
      }
      if (rig.leftLegPivot) {
        rig.leftLegPivot.rotation.x += (-0.06 - rig.leftLegPivot.rotation.x) * blend
        rig.leftLegPivot.rotation.z += (-0.04 - rig.leftLegPivot.rotation.z) * blend
      }
      if (rig.rightLegPivot) {
        rig.rightLegPivot.rotation.x += (0.04 - rig.rightLegPivot.rotation.x) * blend
        rig.rightLegPivot.rotation.z += (0.025 - rig.rightLegPivot.rotation.z) * blend
      }
      if (rig.leftKneePivot) {
        rig.leftKneePivot.rotation.x += (-0.14 - rig.leftKneePivot.rotation.x) * blend
      }
      if (rig.rightKneePivot) {
        rig.rightKneePivot.rotation.x += (-0.08 - rig.rightKneePivot.rotation.x) * blend
      }
      if (rig.leftArmPivot) {
        rig.leftArmPivot.rotation.x += (-0.06 + twitch * 0.03 - rig.leftArmPivot.rotation.x) * blend
        rig.leftArmPivot.rotation.z += (-0.06 - rig.leftArmPivot.rotation.z) * blend
      }
      if (rig.rightArmPivot) {
        rig.rightArmPivot.rotation.x +=
          (0.14 - twitch * 0.03 - rig.rightArmPivot.rotation.x) * blend
        rig.rightArmPivot.rotation.z += (0.06 - rig.rightArmPivot.rotation.z) * blend
      }
      if (rig.leftElbowPivot) {
        rig.leftElbowPivot.rotation.x += (0.24 - rig.leftElbowPivot.rotation.x) * blend
      }
      if (rig.rightElbowPivot) {
        rig.rightElbowPivot.rotation.x += (0.58 - rig.rightElbowPivot.rotation.x) * blend
      }
      if (rig.leftWristPivot) {
        rig.leftWristPivot.rotation.x += (-0.14 - rig.leftWristPivot.rotation.x) * blend
        rig.leftWristPivot.rotation.z *= decay
      }
      if (rig.rightWristPivot) {
        rig.rightWristPivot.rotation.x += (0.12 - rig.rightWristPivot.rotation.x) * blend
        rig.rightWristPivot.rotation.z *= decay
      }
      return
    }

    if (this.type === ENEMY_TYPES.BRUTE) {
      const hipY = rig.restPose?.hipHeight ?? 1.05
      const hoverWave = Math.sin(this.hoverPhase * 1.15) * motionScale
      const isAlert =
        this.state === ENEMY_STATES.INVESTIGATE || this.state === ENEMY_STATES.SEARCH

      if (rig.upperBodyPivot) {
        const targetY = hipY + hoverWave * 0.032
        rig.upperBodyPivot.position.y += (targetY - rig.upperBodyPivot.position.y) * blend
        rig.upperBodyPivot.rotation.x += (-0.11 - rig.upperBodyPivot.rotation.x) * blend
        rig.upperBodyPivot.rotation.y += (0 - rig.upperBodyPivot.rotation.y) * blend
        rig.upperBodyPivot.rotation.z +=
          (0.035 + Math.sin(this.hoverPhase * 0.65) * 0.025 * motionScale - rig.upperBodyPivot.rotation.z) *
          blend
      }
      if (rig.neckPivot) {
        rig.neckPivot.rotation.x += (-0.16 - rig.neckPivot.rotation.x) * blend
        rig.neckPivot.rotation.z +=
          (-0.095 + Math.sin(this.hoverPhase * 0.75) * 0.035 * motionScale - rig.neckPivot.rotation.z) *
          blend
      }
      if (rig.headPivot) {
        rig.headPivot.rotation.x +=
          (0.1 + Math.sin(this.hoverPhase * 0.85) * 0.035 * motionScale - rig.headPivot.rotation.x) *
          blend
        rig.headPivot.rotation.z +=
          (0.135 + Math.sin(this.hoverPhase * 1.1 + 0.5) * 0.07 * motionScale - rig.headPivot.rotation.z) *
          blend
        if (this.state === ENEMY_STATES.IDLE) {
          rig.headPivot.rotation.y +=
            (Math.sin(this.hoverPhase * 0.42) * 0.15 * motionScale - rig.headPivot.rotation.y) *
            blend
        } else if (this.state !== ENEMY_STATES.SEARCH) {
          rig.headPivot.rotation.y += (0 - rig.headPivot.rotation.y) * blend
        }
      }
      if (rig.leftLegPivot) {
        rig.leftLegPivot.rotation.x += (-0.04 + hoverWave * 0.05 - rig.leftLegPivot.rotation.x) * blend
        rig.leftLegPivot.rotation.z += (-0.04 - rig.leftLegPivot.rotation.z) * blend
      }
      if (rig.rightLegPivot) {
        rig.rightLegPivot.rotation.x += (-0.04 - hoverWave * 0.05 - rig.rightLegPivot.rotation.x) * blend
        rig.rightLegPivot.rotation.z += (0.035 - rig.rightLegPivot.rotation.z) * blend
      }
      const idleArmX = 0.08 + Math.sin(this.hoverPhase * 0.75) * 0.04 * motionScale
      if (rig.leftArmPivot) {
        rig.leftArmPivot.rotation.x += (idleArmX - rig.leftArmPivot.rotation.x) * blend
        rig.leftArmPivot.rotation.z += (-0.08 - rig.leftArmPivot.rotation.z) * blend
      }
      if (rig.rightArmPivot) {
        rig.rightArmPivot.rotation.x += (idleArmX - rig.rightArmPivot.rotation.x) * blend
        rig.rightArmPivot.rotation.z += (0.09 - rig.rightArmPivot.rotation.z) * blend
      }
      if (rig.leftElbowPivot) {
        rig.leftElbowPivot.rotation.x += (0.3 - rig.leftElbowPivot.rotation.x) * blend
      }
      if (rig.rightElbowPivot) {
        rig.rightElbowPivot.rotation.x += (0.32 - rig.rightElbowPivot.rotation.x) * blend
      }
      if (rig.leftWristPivot) {
        rig.leftWristPivot.rotation.x += (-0.14 - rig.leftWristPivot.rotation.x) * blend
        rig.leftWristPivot.rotation.z *= decay
      }
      if (rig.rightWristPivot) {
        rig.rightWristPivot.rotation.x += (-0.16 - rig.rightWristPivot.rotation.x) * blend
        rig.rightWristPivot.rotation.z *= decay
      }

      this._updatePhantomSpectralEffects(false, isAlert, 0)
      return
    }

    if (rig.leftLegPivot) rig.leftLegPivot.rotation.x *= decay
    if (rig.rightLegPivot) rig.rightLegPivot.rotation.x *= decay
    if (rig.leftArmPivot) rig.leftArmPivot.rotation.x *= decay
    if (rig.rightArmPivot) rig.rightArmPivot.rotation.x *= decay
  }

  _captureAttackStartPose() {
    const rig = this.mesh?.userData?.rig
    const p = this._attackStartPose
    if (!rig || !p) return

    p.upperY = rig.upperBodyPivot?.position?.y ?? rig.restPose?.hipHeight ?? 1.0
    p.upperRx = rig.upperBodyPivot?.rotation?.x ?? 0
    p.upperRy = rig.upperBodyPivot?.rotation?.y ?? 0
    p.upperRz = rig.upperBodyPivot?.rotation?.z ?? 0
    p.lowerRobeRx = rig.lowerRobePivot?.rotation?.x ?? 0
    p.neckRx = rig.neckPivot?.rotation?.x ?? 0
    p.neckRz = rig.neckPivot?.rotation?.z ?? 0
    p.headRx = rig.headPivot?.rotation?.x ?? 0
    p.headRy = rig.headPivot?.rotation?.y ?? 0
    p.headRz = rig.headPivot?.rotation?.z ?? 0
    p.leftArmRx = rig.leftArmPivot?.rotation?.x ?? 0
    p.leftArmRz = rig.leftArmPivot?.rotation?.z ?? 0
    p.rightArmRx = rig.rightArmPivot?.rotation?.x ?? 0
    p.rightArmRz = rig.rightArmPivot?.rotation?.z ?? 0
    p.leftElbowRx = rig.leftElbowPivot?.rotation?.x ?? 0
    p.rightElbowRx = rig.rightElbowPivot?.rotation?.x ?? 0
    p.leftWristRx = rig.leftWristPivot?.rotation?.x ?? 0
    p.leftWristRz = rig.leftWristPivot?.rotation?.z ?? 0
    p.rightWristRx = rig.rightWristPivot?.rotation?.x ?? 0
    p.rightWristRz = rig.rightWristPivot?.rotation?.z ?? 0
    p.leftLegRx = rig.leftLegPivot?.rotation?.x ?? 0
    p.rightLegRx = rig.rightLegPivot?.rotation?.x ?? 0
    p.leftKneeRx = rig.leftKneePivot?.rotation?.x ?? 0
    p.rightKneeRx = rig.rightKneePivot?.rotation?.x ?? 0
  }

  _enterAttackState() {
    this.state = ENEMY_STATES.ATTACK
    this.attackTimer = 0
    this.hasDealtDamageInAttack = false
    this.currentPathWaypoints = []
    this.currentPathIndex = 0
    this._stuckTimer = 0
    this._captureAttackStartPose()
  }

  /**
   * Articulates arms, torso, and claws during attack sequence per archetype.
   * Synchronized with -Z forward convention, smooth entry blend, and ceiling-safe bounds.
   */
  _animateAttack(progress) {
    const rig = this.mesh?.userData?.rig
    if (!rig) return

    const sp = this._attackStartPose
    const entryRatio = Math.min(1, Math.max(0, progress / 0.16))
    const entryBlend = entryRatio * entryRatio * (3 - 2 * entryRatio)
    const mixStart = (startVal, targetVal) =>
      progress < 0.16 ? startVal + (targetVal - startVal) * entryBlend : targetVal

    if (this.type === ENEMY_TYPES.BRUTE) {
      // The Phantom towering double-arm overhead cleave (capped <= 2.65m below 3m ceiling) & forward slam
      const hipY = rig.restPose?.hipHeight ?? 1.05
      let uY,
        uRx,
        uRz,
        nRx,
        hRx,
        hRz,
        lArmRx,
        lArmRz,
        rArmRx,
        rArmRz,
        lElbRx,
        rElbRx,
        lWrRx,
        rWrRx,
        legTrailRx

      if (progress < 0.38) {
        const p = progress / 0.38
        const ease = p * p * (3 - 2 * p)
        uY = hipY + 0.03 * ease
        uRx = -0.11 + 0.07 * ease
        uRz = 0.035 + 0.035 * ease
        nRx = -0.16 + 0.1 * ease
        hRx = 0.1 + 0.06 * ease
        hRz = 0.135 + 0.1 * ease
        lArmRx = 0.1 + 1.62 * ease
        rArmRx = 0.1 + 1.62 * ease
        lArmRz = -0.08 - 0.24 * ease
        rArmRz = 0.09 + 0.24 * ease
        lElbRx = 0.3 + 0.14 * ease
        rElbRx = 0.3 + 0.14 * ease
        lWrRx = -0.14 - 0.12 * ease
        rWrRx = -0.14 - 0.12 * ease
        legTrailRx = -0.18 + 0.08 * ease
      } else if (progress < 0.68) {
        const p = (progress - 0.38) / 0.3
        const snap = 1 - Math.pow(1 - p, 2)
        uY = hipY + 0.03 - 0.05 * snap
        uRx = -0.04 - 0.36 * snap
        uRz = 0.07 - 0.07 * snap
        nRx = -0.06 - 0.24 * snap
        hRx = 0.16 + 0.08 * snap
        hRz = 0.235 - 0.25 * snap
        lArmRx = 1.72 - 1.3 * snap
        rArmRx = 1.72 - 1.3 * snap
        lArmRz = -0.32 + 0.26 * snap
        rArmRz = 0.33 - 0.26 * snap
        lElbRx = 0.44 - 0.16 * snap
        rElbRx = 0.44 - 0.16 * snap
        lWrRx = -0.26 + 0.64 * snap
        rWrRx = -0.26 + 0.64 * snap
        legTrailRx = -0.1 - 0.24 * snap
      } else {
        const p = (progress - 0.68) / 0.32
        const rec = p * p * (3 - 2 * p)
        uY = hipY - 0.02 + 0.02 * rec
        uRx = -0.4 + 0.29 * rec
        uRz = 0.0 + 0.035 * rec
        nRx = -0.3 + 0.14 * rec
        hRx = 0.24 - 0.14 * rec
        hRz = -0.015 + 0.15 * rec
        lArmRx = 0.42 - 0.32 * rec
        rArmRx = 0.42 - 0.32 * rec
        lArmRz = -0.06 - 0.02 * rec
        rArmRz = 0.07 + 0.02 * rec
        lElbRx = 0.28 + 0.02 * rec
        rElbRx = 0.28 + 0.02 * rec
        lWrRx = 0.38 - 0.52 * rec
        rWrRx = 0.38 - 0.52 * rec
        legTrailRx = -0.34 + 0.24 * rec
      }

      if (rig.upperBodyPivot) {
        rig.upperBodyPivot.position.y = mixStart(sp.upperY, uY)
        rig.upperBodyPivot.rotation.x = mixStart(sp.upperRx, uRx)
        rig.upperBodyPivot.rotation.y = mixStart(sp.upperRy, 0)
        rig.upperBodyPivot.rotation.z = mixStart(sp.upperRz, uRz)
      }
      if (rig.neckPivot) {
        rig.neckPivot.rotation.x = mixStart(sp.neckRx, nRx)
        rig.neckPivot.rotation.z = mixStart(sp.neckRz, -0.095)
      }
      if (rig.headPivot) {
        rig.headPivot.rotation.x = mixStart(sp.headRx, hRx)
        rig.headPivot.rotation.y = mixStart(sp.headRy, 0)
        rig.headPivot.rotation.z = mixStart(sp.headRz, hRz)
      }
      if (rig.leftArmPivot) {
        rig.leftArmPivot.rotation.x = mixStart(sp.leftArmRx, lArmRx)
        rig.leftArmPivot.rotation.z = mixStart(sp.leftArmRz, lArmRz)
      }
      if (rig.rightArmPivot) {
        rig.rightArmPivot.rotation.x = mixStart(sp.rightArmRx, rArmRx)
        rig.rightArmPivot.rotation.z = mixStart(sp.rightArmRz, rArmRz)
      }
      if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = mixStart(sp.leftElbowRx, lElbRx)
      if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = mixStart(sp.rightElbowRx, rElbRx)
      if (rig.leftWristPivot) {
        rig.leftWristPivot.rotation.x = mixStart(sp.leftWristRx, lWrRx)
        rig.leftWristPivot.rotation.z = mixStart(sp.leftWristRz, 0)
      }
      if (rig.rightWristPivot) {
        rig.rightWristPivot.rotation.x = mixStart(sp.rightWristRx, rWrRx)
        rig.rightWristPivot.rotation.z = mixStart(sp.rightWristRz, 0)
      }
      if (rig.leftLegPivot) rig.leftLegPivot.rotation.x = mixStart(sp.leftLegRx, legTrailRx)
      if (rig.rightLegPivot) rig.rightLegPivot.rotation.x = mixStart(sp.rightLegRx, legTrailRx * 0.9)
      return
    }

    if (this.type === ENEMY_TYPES.HUNTER) {
      // The Revenant staggered opposing forward cross-slash & snapped lunge (both arms drive forward)
      const hipY = rig.restPose?.hipHeight ?? 0.948
      let uY,
        uRx,
        uRy,
        uRz,
        nRx,
        hRx,
        hRz,
        lArmRx,
        lArmRz,
        rArmRx,
        rArmRz,
        lElbRx,
        rElbRx,
        lWrRx,
        rWrRx

      if (progress < 0.26) {
        const p = progress / 0.26
        const ease = p * p * (3 - 2 * p)
        uY = hipY - 0.012 * ease
        uRx = -0.14 + 0.08 * ease
        uRy = 0.05 + 0.16 * ease
        uRz = -0.055 - 0.04 * ease
        nRx = -0.12 + 0.05 * ease
        hRx = 0.1 + 0.05 * ease
        hRz = -0.11 - 0.07 * ease
        lArmRx = -0.62 * ease
        lArmRz = -0.06 - 0.2 * ease
        rArmRx = 0.14 - 0.46 * ease
        rArmRz = 0.06 + 0.22 * ease
        lElbRx = 0.24 + 0.6 * ease
        rElbRx = 0.58 + 0.18 * ease
        lWrRx = -0.14 - 0.1 * ease
        rWrRx = 0.12 - 0.34 * ease
      } else if (progress < 0.6) {
        const p = (progress - 0.26) / 0.34
        const snap = 1 - Math.pow(1 - p, 2)
        uY = hipY - 0.012 - 0.016 * snap
        uRx = -0.06 - 0.28 * snap
        uRy = 0.21 - 0.43 * snap
        uRz = -0.095 + 0.15 * snap
        nRx = -0.07 - 0.15 * snap
        hRx = 0.15 + 0.11 * snap
        hRz = -0.18 + 0.22 * snap
        lArmRx = -0.62 + 1.74 * snap
        lArmRz = -0.26 + 0.48 * snap
        rArmRx = -0.32 + 1.6 * snap
        rArmRz = 0.28 - 0.48 * snap
        lElbRx = 0.84 - 0.52 * snap
        rElbRx = 0.76 - 0.5 * snap
        lWrRx = -0.24 + 0.62 * snap
        rWrRx = -0.22 + 0.64 * snap
      } else {
        const p = (progress - 0.6) / 0.4
        const rec = p * p * (3 - 2 * p)
        uY = hipY - 0.028 + 0.028 * rec
        uRx = -0.34 + 0.2 * rec
        uRy = -0.22 + 0.27 * rec
        uRz = 0.055 - 0.11 * rec
        nRx = -0.22 + 0.1 * rec
        hRx = 0.26 - 0.16 * rec
        hRz = 0.04 - 0.15 * rec
        lArmRx = 1.12 - 1.18 * rec
        lArmRz = 0.22 - 0.28 * rec
        rArmRx = 1.28 - 1.14 * rec
        rArmRz = -0.2 + 0.26 * rec
        lElbRx = 0.32 - 0.08 * rec
        rElbRx = 0.26 + 0.32 * rec
        lWrRx = 0.38 - 0.52 * rec
        rWrRx = 0.42 - 0.3 * rec
      }

      if (rig.upperBodyPivot) {
        rig.upperBodyPivot.position.y = mixStart(sp.upperY, uY)
        rig.upperBodyPivot.rotation.x = mixStart(sp.upperRx, uRx)
        rig.upperBodyPivot.rotation.y = mixStart(sp.upperRy, uRy)
        rig.upperBodyPivot.rotation.z = mixStart(sp.upperRz, uRz)
      }
      if (rig.neckPivot) {
        rig.neckPivot.rotation.x = mixStart(sp.neckRx, nRx)
        rig.neckPivot.rotation.z = mixStart(sp.neckRz, 0.085)
      }
      if (rig.headPivot) {
        rig.headPivot.rotation.x = mixStart(sp.headRx, hRx)
        rig.headPivot.rotation.y = mixStart(sp.headRy, 0)
        rig.headPivot.rotation.z = mixStart(sp.headRz, hRz)
      }
      if (rig.leftArmPivot) {
        rig.leftArmPivot.rotation.x = mixStart(sp.leftArmRx, lArmRx)
        rig.leftArmPivot.rotation.z = mixStart(sp.leftArmRz, lArmRz)
      }
      if (rig.rightArmPivot) {
        rig.rightArmPivot.rotation.x = mixStart(sp.rightArmRx, rArmRx)
        rig.rightArmPivot.rotation.z = mixStart(sp.rightArmRz, rArmRz)
      }
      if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = mixStart(sp.leftElbowRx, lElbRx)
      if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = mixStart(sp.rightElbowRx, rElbRx)
      if (rig.leftWristPivot) {
        rig.leftWristPivot.rotation.x = mixStart(sp.leftWristRx, lWrRx)
        rig.leftWristPivot.rotation.z = mixStart(sp.leftWristRz, 0)
      }
      if (rig.rightWristPivot) {
        rig.rightWristPivot.rotation.x = mixStart(sp.rightWristRx, rWrRx)
        rig.rightWristPivot.rotation.z = mixStart(sp.rightWristRz, 0)
      }

      // Smoothly plant & settle legs into a braced stance instead of freezing mid-stride
      const plantAlpha = Math.min(1, progress / 0.35)
      const plantEase = plantAlpha * plantAlpha * (3 - 2 * plantAlpha)
      if (rig.leftLegPivot) {
        rig.leftLegPivot.rotation.x = sp.leftLegRx + (0.14 - sp.leftLegRx) * plantEase
      }
      if (rig.rightLegPivot) {
        rig.rightLegPivot.rotation.x = sp.rightLegRx + (-0.14 - sp.rightLegRx) * plantEase
      }
      if (rig.leftKneePivot) {
        rig.leftKneePivot.rotation.x = sp.leftKneeRx + (-0.24 - sp.leftKneeRx) * plantEase
      }
      if (rig.rightKneePivot) {
        rig.rightKneePivot.rotation.x = sp.rightKneeRx + (-0.16 - sp.rightKneeRx) * plantEase
      }
      return
    }

    // The Wraith supernatural forward lunge & asymmetric twin-claw rake
    const hipY = rig.restPose?.hipHeight ?? 1.08
    let uRx,
      nRx,
      hRx,
      hRz,
      lowerRobeRx,
      lArmRx,
      lArmRz,
      rArmRx,
      rArmRz,
      lElbRx,
      rElbRx,
      lWrRx,
      lWrRz,
      rWrRx,
      rWrRz,
      legTrailRx

    if (progress < 0.28) {
      const p = progress / 0.28
      const ease = p * p * (3 - 2 * p)
      uRx = -0.14 + 0.2 * ease
      nRx = -0.12 + 0.14 * ease
      hRx = 0.08 + 0.04 * ease
      hRz = 0.18 * ease
      lowerRobeRx = -0.1 + 0.06 * ease
      lArmRx = 0.08 - 0.66 * ease
      rArmRx = 0.08 - 0.76 * ease
      lArmRz = -0.06 - 0.2 * ease
      rArmRz = 0.06 + 0.2 * ease
      lElbRx = 0.36 + 0.59 * ease
      rElbRx = 0.38 + 0.67 * ease
      lWrRx = -0.16 - 0.1 * ease
      lWrRz = -0.08 * ease
      rWrRx = -0.18 - 0.1 * ease
      rWrRz = 0.09 * ease
      legTrailRx = -0.16 + 0.08 * ease
    } else if (progress < 0.6) {
      const p = (progress - 0.28) / 0.32
      const snap = 1 - Math.pow(1 - p, 2)
      uRx = 0.06 - 0.4 * snap
      nRx = 0.02 - 0.26 * snap
      hRx = 0.12 + 0.1 * snap
      hRz = 0.18 - 0.3 * snap
      lowerRobeRx = -0.04 - 0.2 * snap
      lArmRx = -0.58 + 1.76 * snap
      rArmRx = -0.68 + 1.96 * snap
      lArmRz = -0.26 + 0.38 * snap
      rArmRz = 0.26 - 0.38 * snap
      lElbRx = 0.95 - 0.67 * snap
      rElbRx = 1.05 - 0.79 * snap
      lWrRx = -0.26 + 0.68 * snap
      lWrRz = -0.08 + 0.2 * snap
      rWrRx = -0.28 + 0.72 * snap
      rWrRz = 0.09 - 0.22 * snap
      legTrailRx = -0.08 - 0.24 * snap
    } else {
      const p = (progress - 0.6) / 0.4
      const rec = p * p * (3 - 2 * p)
      uRx = -0.34 + 0.26 * rec
      nRx = -0.24 + 0.14 * rec
      hRx = 0.22 - 0.14 * rec
      hRz = -0.12 + 0.12 * rec
      lowerRobeRx = -0.24 + 0.18 * rec
      lArmRx = 1.18 - 1.1 * rec
      rArmRx = 1.28 - 1.2 * rec
      lArmRz = 0.12 - 0.18 * rec
      rArmRz = -0.12 + 0.18 * rec
      lElbRx = 0.28 + 0.08 * rec
      rElbRx = 0.26 + 0.12 * rec
      lWrRx = 0.42 - 0.58 * rec
      lWrRz = 0.12 - 0.12 * rec
      rWrRx = 0.44 - 0.62 * rec
      rWrRz = -0.13 + 0.13 * rec
      legTrailRx = -0.32 + 0.24 * rec
    }

    if (rig.upperBodyPivot) {
      rig.upperBodyPivot.position.y = mixStart(sp.upperY, hipY)
      rig.upperBodyPivot.rotation.x = mixStart(sp.upperRx, uRx)
      rig.upperBodyPivot.rotation.y = mixStart(sp.upperRy, 0)
      rig.upperBodyPivot.rotation.z = mixStart(sp.upperRz, 0)
    }
    if (rig.lowerRobePivot) {
      rig.lowerRobePivot.rotation.x = mixStart(sp.lowerRobeRx, lowerRobeRx)
    }
    if (rig.neckPivot) {
      rig.neckPivot.rotation.x = mixStart(sp.neckRx, nRx)
      rig.neckPivot.rotation.z = mixStart(sp.neckRz, 0)
    }
    if (rig.headPivot) {
      rig.headPivot.rotation.x = mixStart(sp.headRx, hRx)
      rig.headPivot.rotation.y = mixStart(sp.headRy, 0)
      rig.headPivot.rotation.z = mixStart(sp.headRz, hRz)
    }
    if (rig.leftArmPivot) {
      rig.leftArmPivot.rotation.x = mixStart(sp.leftArmRx, lArmRx)
      rig.leftArmPivot.rotation.z = mixStart(sp.leftArmRz, lArmRz)
    }
    if (rig.rightArmPivot) {
      rig.rightArmPivot.rotation.x = mixStart(sp.rightArmRx, rArmRx)
      rig.rightArmPivot.rotation.z = mixStart(sp.rightArmRz, rArmRz)
    }
    if (rig.leftElbowPivot) rig.leftElbowPivot.rotation.x = mixStart(sp.leftElbowRx, lElbRx)
    if (rig.rightElbowPivot) rig.rightElbowPivot.rotation.x = mixStart(sp.rightElbowRx, rElbRx)
    if (rig.leftWristPivot) {
      rig.leftWristPivot.rotation.x = mixStart(sp.leftWristRx, lWrRx)
      rig.leftWristPivot.rotation.z = mixStart(sp.leftWristRz, lWrRz)
    }
    if (rig.rightWristPivot) {
      rig.rightWristPivot.rotation.x = mixStart(sp.rightWristRx, rWrRx)
      rig.rightWristPivot.rotation.z = mixStart(sp.rightWristRz, rWrRz)
    }
    if (rig.leftLegPivot) rig.leftLegPivot.rotation.x = mixStart(sp.leftLegRx, legTrailRx)
    if (rig.rightLegPivot) rig.rightLegPivot.rotation.x = mixStart(sp.rightLegRx, legTrailRx * 0.92)
  }

  /**
   * Main per-frame AI update loop. Handles states, transitions, perception, navigation, and attacks.
   */
  update(delta = 0, playerContext = null, runtimeOptions = null) {
    if (this.isDisposed || !this.maze || !Number.isFinite(delta) || delta <= 0) {
      return null
    }

    if (runtimeOptions) {
      if (
        typeof runtimeOptions.particlesEnabled === 'boolean' &&
        runtimeOptions.particlesEnabled !== this._particlesEnabled
      ) {
        this.setParticlesEnabled(runtimeOptions.particlesEnabled)
      }
      if (
        typeof runtimeOptions.reducedMotion === 'boolean' &&
        runtimeOptions.reducedMotion !== this._reducedMotion
      ) {
        this.setReducedMotion(runtimeOptions.reducedMotion)
      }
    }

    const motionScale = this._reducedMotion ? 0.35 : 1.0
    this.hoverPhase = (this.hoverPhase + delta * 2.1 * motionScale) % (Math.PI * 2)
    this.repathCooldown -= delta
    this.attackCooldownTimer = Math.max(0, this.attackCooldownTimer - delta)
    this._stuckRecoveryTimer = Math.max(0, this._stuckRecoveryTimer - delta)

    let distToPlayer = Infinity
    if (playerContext?.playerWorldPos) {
      const dx = playerContext.playerWorldPos.x - this.worldPos.x
      const dz = playerContext.playerWorldPos.z - this.worldPos.z
      distToPlayer = Math.hypot(dx, dz)
    }

    const disp = Math.hypot(this.worldPos.x - this._lastWorldPos.x, this.worldPos.z - this._lastWorldPos.z)
    const isMovingState =
      (this.state === ENEMY_STATES.CHASE ||
        this.state === ENEMY_STATES.INVESTIGATE ||
        this.state === ENEMY_STATES.PATROL) &&
      !this.isStunned &&
      this.stunTimer <= 0 &&
      this.state !== ENEMY_STATES.ATTACK &&
      this.state !== ENEMY_STATES.IDLE &&
      this.state !== ENEMY_STATES.SEARCH

    // When Wrath is actively engaged in close-quarters combat during CHASE
    // (within 1.5x attack range or close proximity), holding combat stance during attack cooldown
    // is expected combat behaviour, not being navigationally stuck.
    const isCloseCombatEngagement =
      this.type === ENEMY_TYPES.STALKER &&
      this.state === ENEMY_STATES.CHASE &&
      distToPlayer <= Math.max(this.config.attackRange * 1.5, (this.config.closeProximityRange || 2.0))

    if (isCloseCombatEngagement) {
      this._stuckTimer = 0
    } else if (isMovingState) {
      if (disp < 0.04 * delta) {
        this._stuckTimer += delta
        // Stage 1 (0.5s): Reassess target & request immediate repath
        if (this._stuckTimer >= 0.5 && this._stuckTimer < 1.0) {
          this._needsImmediateRepath = true
          this.repathCooldown = 0
        }
        // Stage 2 (1.0s): Reorient & clear stale waypoints
        else if (this._stuckTimer >= 1.0 && this._stuckTimer < 1.8) {
          this.currentPathWaypoints = []
          this.currentPathIndex = 0
          this._needsImmediateRepath = true
          this.repathCooldown = 0
        }
        // Stage 3 (1.8s): Fallback & resume alternative state
        else if (this._stuckTimer >= 1.8) {
          this._stuckTimer = 0
          this.currentPathWaypoints = []
          this.currentPathIndex = 0
          this._needsImmediateRepath = true
          this.repathCooldown = 0

          if (this.state === ENEMY_STATES.CHASE) {
            this.state = ENEMY_STATES.INVESTIGATE
            this.investigateTarget = this.lastKnownPlayerCell || this.getGridCell()
            this._stuckRecoveryTimer = 2.0
          } else if (this.state === ENEMY_STATES.INVESTIGATE) {
            this.state = ENEMY_STATES.SEARCH
            this.searchTimer = this.config.searchDuration
          } else if (this.state === ENEMY_STATES.PATROL && this.patrolRoute.length > 0) {
            this.currentPatrolIndex = (this.currentPatrolIndex + 1) % this.patrolRoute.length
          }
        }
      } else {
        this._stuckTimer = Math.max(0, this._stuckTimer - delta * 1.5)
      }
    } else {
      this._stuckTimer = 0
    }
    this._lastWorldPos.x = this.worldPos.x
    this._lastWorldPos.z = this.worldPos.z

    this._skipFarVisualArticulation =
      Boolean(playerContext?.playerWorldPos) &&
      distToPlayer > 34 &&
      this.state !== ENEMY_STATES.ATTACK &&
      this.state !== ENEMY_STATES.CHASE

    if (
      this.type === ENEMY_TYPES.BRUTE &&
      this.state !== ENEMY_STATES.ATTACK &&
      !this._skipFarVisualArticulation
    ) {
      const isChaseState = this.state === ENEMY_STATES.CHASE
      const isAlertState =
        this.state === ENEMY_STATES.INVESTIGATE || this.state === ENEMY_STATES.SEARCH
      this._updatePhantomSpectralEffects(isChaseState, isAlertState, delta)
    }

    if (this.type !== ENEMY_TYPES.BRUTE || this.state === ENEMY_STATES.ATTACK || this.stunTimer > 0) {
      this._spectralTime = (this._spectralTime + delta) % 1000
    }

    const activeEffects = playerContext?.activeEffects || null
    const timeFragmentSlowed =
      Boolean(playerContext?.playerWorldPos) &&
      (activeEffects?.timeFragmentRemainingMs || 0) > 0 &&
      distToPlayer <= TIME_FRAGMENT_RADIUS_TILES * CELL_SIZE
    this.isTimeSlowed = timeFragmentSlowed
    this.speedMultiplier = timeFragmentSlowed ? TIME_FRAGMENT_SPEED_MULTIPLIER : 1.0

    const watchersEyeRevealed =
      Boolean(playerContext?.playerWorldPos) &&
      (activeEffects?.watchersEyeRemainingMs || 0) > 0 &&
      distToPlayer <= WATCHERS_EYE_RADIUS_TILES * CELL_SIZE
    this.setWatchersEyeReveal(watchersEyeRevealed, this._spectralTime)

    // Echo Pulse stun freezes movement and interrupts attacks cleanly without corrupting state machine
    if (this.stunTimer > 0) {
      this.stunTimer = Math.max(0, this.stunTimer - delta)
      this._dampLimbs(delta * 0.45)
      if (!this._reducedMotion && this.mesh?.userData?.rig?.headPivot) {
        const rig = this.mesh.userData.rig
        rig.headPivot.rotation.x +=
          (0.28 - rig.headPivot.rotation.x) * (1 - Math.exp(-8 * delta))
      }

      if (this.stunTimer <= 0) {
        this.isStunned = false
        const targetState = this._preStunState || ENEMY_STATES.PATROL
        this._preStunState = null
        const perceptionNow = this._checkPerception(playerContext)
        if (targetState === ENEMY_STATES.CHASE) {
          if (perceptionNow.isHidden) {
            this.state = ENEMY_STATES.INVESTIGATE
            this.investigateTarget =
              this.lastKnownPlayerCell ||
              playerContext?.playerGridCell ||
              this.getGridCell()
            if (this.investigateTarget) {
              this._tryNavigateToCell(this.investigateTarget, {
                runtimeOptions,
                urgent: true,
              })
            }
          } else {
            this.state = ENEMY_STATES.CHASE
            this.repathCooldown = 0
            this._needsImmediateRepath = true
          }
        } else if (targetState === ENEMY_STATES.INVESTIGATE) {
          this.state = ENEMY_STATES.INVESTIGATE
          if (this.investigateTarget) {
            this._tryNavigateToCell(this.investigateTarget, {
              runtimeOptions,
              urgent: true,
            })
          } else {
            this.state = ENEMY_STATES.PATROL
          }
        } else {
          this.state = targetState
        }
      }

      updateEnemyVisualState(this.mesh, this.state, {
        stunned: this.isStunned,
        slowed: this.isTimeSlowed,
      })
      this._skipFarVisualArticulation = false

      return {
        attackHit: null,
        state: this.state,
        enemyType: this.type,
        worldPos: { ...this.worldPos },
        isStunned: this.isStunned,
        isTimeSlowed: this.isTimeSlowed,
        speedMultiplier: this.speedMultiplier,
        isWatchersEyeRevealed: this.isWatchersEyeRevealed,
      }
    }

    const perception = this._checkPerception(playerContext)
    const isHidden = perception.isHidden
    let attackHit = null

    // --- State Machine Transitions & Updates ---
    switch (this.state) {
      case ENEMY_STATES.ATTACK: {
        // Face player smoothly during attack
        if (playerContext?.playerWorldPos) {
          const dx = playerContext.playerWorldPos.x - this.worldPos.x
          const dz = playerContext.playerWorldPos.z - this.worldPos.z
          const targetYaw = Math.atan2(-dx, -dz)
          let diff = targetYaw - this.yaw
          while (diff > Math.PI) diff -= Math.PI * 2
          while (diff < -Math.PI) diff += Math.PI * 2
          this.yaw += diff * (1 - Math.exp(-14 * delta))
          if (this.mesh) {
            this.mesh.rotation.y = this.yaw
          }
        }

        this.attackTimer += delta
        const attackProgress = Math.min(1, this.attackTimer / this.config.attackDuration)
        this._animateAttack(attackProgress)

        // Damage strike window: check if strike connects at attackHitDelay
        // Ensures exactly one damage event per attack
        if (this.attackTimer >= this.config.attackHitDelay && !this.hasDealtDamageInAttack) {
          this.hasDealtDamageInAttack = true
          // Synchronized check against actual distance between enemy and visible player
          if (!isHidden && distToPlayer <= this.config.attackRange * 1.25) {
            attackHit = {
              enemyId: this.id,
              enemyType: this.type,
              damage: this.config.attackDamage,
              position: { ...this.worldPos },
              playerPos: playerContext.playerWorldPos ? { ...playerContext.playerWorldPos } : null,
            }
          }
        }

        // When attack duration finishes, enter cooldown and transition
        if (this.attackTimer >= this.config.attackDuration) {
          this.attackCooldownTimer = this.config.attackCooldown
          this.attackTimer = 0
          this.hasDealtDamageInAttack = false
          this.currentPathWaypoints = []
          this.currentPathIndex = 0
          this._stuckTimer = 0
          this._stuckRecoveryTimer = 0

          if (!isHidden && (perception.canSee || distToPlayer <= this.config.closeProximityRange)) {
            this.state = ENEMY_STATES.CHASE
            this.repathCooldown = 0
            this._needsImmediateRepath = true
          } else {
            this.state = ENEMY_STATES.INVESTIGATE
            this.investigateTarget = playerContext?.playerGridCell || this.lastKnownPlayerCell
            if (this.investigateTarget) {
              this._tryNavigateToCell(this.investigateTarget, {
                runtimeOptions,
                urgent: true,
              })
            }
          }
        }
        break
      }

      case ENEMY_STATES.CHASE: {
        // Wrath smoothly faces the player whenever visible or in close combat proximity
        if (
          this.type === ENEMY_TYPES.STALKER &&
          !isHidden &&
          playerContext?.playerWorldPos &&
          (perception.canSee || distToPlayer <= Math.max(this.config.attackRange * 1.5, (this.config.closeProximityRange || 2.0)))
        ) {
          const dx = playerContext.playerWorldPos.x - this.worldPos.x
          const dz = playerContext.playerWorldPos.z - this.worldPos.z
          const targetYaw = Math.atan2(-dx, -dz)
          let diff = targetYaw - this.yaw
          while (diff > Math.PI) diff -= Math.PI * 2
          while (diff < -Math.PI) diff += Math.PI * 2
          const turnAlpha = 1 - Math.exp(-this.config.turnSpeed * delta)
          this.yaw += diff * turnAlpha
          if (this.mesh) {
            this.mesh.rotation.y = this.yaw
          }
        }

        // Close-range attack check: if in attack range and cooldown ready, strike immediately
        if (!isHidden && distToPlayer <= this.config.attackRange && this.attackCooldownTimer <= 0) {
          this._enterAttackState()
          break
        }

        // If in attack range but cooldown still active: hold combat stance without charging forward into player or obstacle
        if (!isHidden && distToPlayer <= this.config.attackRange) {
          this._dampLimbs(delta)
          this.currentPathWaypoints = []
          this.currentPathIndex = 0
          this._stuckTimer = 0
          break
        }

        if (perception.canSee) {
          this.awareness = 1.0
          this.loseSightTimer = this.config.loseSightDuration
          this.lastKnownPlayerPos = { ...playerContext.playerWorldPos }
          this.lastKnownPlayerCell = playerContext.playerGridCell
            ? { ...playerContext.playerGridCell }
            : worldToGrid(playerContext.playerWorldPos.x, playerContext.playerWorldPos.z, this.maze)

          // Wrath-specific close-range direct pursuit in same cell or direct LOS
          const curCell = this.getGridCell()
          const pCell = this.lastKnownPlayerCell
          const inSameCell = Boolean(curCell && pCell && curCell.row === pCell.row && curCell.col === pCell.col)
          const hasDirectSight = Boolean(
            playerContext?.playerWorldPos &&
              checkLineOfSight(this.worldPos, playerContext.playerWorldPos, this.maze)
          )

          if (this.type === ENEMY_TYPES.STALKER && (inSameCell || (hasDirectSight && distToPlayer <= 7.0))) {
            if (distToPlayer > this.config.attackRange) {
              this.currentPathWaypoints = [{
                x: playerContext.playerWorldPos.x,
                z: playerContext.playerWorldPos.z,
              }]
              this.currentPathIndex = 0
              this.targetGridCell = pCell
              this._needsImmediateRepath = false
              this._chaseStuckCount = 0
              this.repathCooldown = this._getChaseRepathInterval()
            }
          } else if (this.lastKnownPlayerCell && (this._needsImmediateRepath || this.repathCooldown <= 0)) {
            const hasRemainingPath =
              this.currentPathWaypoints.length > 0 &&
              this.currentPathIndex < this.currentPathWaypoints.length
            const targetChanged =
              !this.targetGridCell ||
              Math.abs(this.lastKnownPlayerCell.row - this.targetGridCell.row) +
                Math.abs(this.lastKnownPlayerCell.col - this.targetGridCell.col) >= 1
            const urgentCloseRange =
              distToPlayer <= Math.max(4.5, (this.config.closeProximityRange || 2.0) * 2.0)

            if (
              this._needsImmediateRepath ||
              targetChanged ||
              !hasRemainingPath ||
              urgentCloseRange ||
              this._chaseStuckCount >= 3
            ) {
              const urgent = Boolean(
                this._needsImmediateRepath ||
                  urgentCloseRange ||
                  !this.targetGridCell ||
                  !hasRemainingPath ||
                  this._chaseStuckCount >= 3
              )
              const planned = this._tryNavigateToCell(this.lastKnownPlayerCell, {
                runtimeOptions,
                urgent,
                targetWorldPos: playerContext?.playerWorldPos || this.lastKnownPlayerPos,
              })
              if (planned) {
                this._needsImmediateRepath = false
                this._chaseStuckCount = 0
                this.repathCooldown = this._getChaseRepathInterval()
              }
            } else {
              this.repathCooldown = this._getChaseRepathInterval()
            }
          }
        } else {
          // Lost direct line of sight (decays faster when player breaks LOS inside a hiding spot)
          this.loseSightTimer -= delta * (perception.isHidingSpotConcealed ? 1.85 : 1.0)
          if (this.loseSightTimer <= 0) {
            // Give up chase and investigate last known position
            this.state = ENEMY_STATES.INVESTIGATE
            this.investigateTarget = this.lastKnownPlayerCell
            this._chaseStuckCount = 0
            this._tryNavigateToCell(this.investigateTarget, {
              runtimeOptions,
              urgent: true,
            })
            break
          }
        }

        const rig = this.mesh?.userData?.rig
        if (rig?.headPivot) {
          rig.headPivot.rotation.y += (0 - rig.headPivot.rotation.y) * (1 - Math.exp(-8 * delta))
        }

        const chaseMove = this._moveAlongPath(
          this.config.chaseSpeed * this.speedMultiplier,
          delta
        )
        this._chaseStuckCount =
          chaseMove.moved || chaseMove.arrived ? 0 : this._chaseStuckCount + 1
        break
      }

      case ENEMY_STATES.INVESTIGATE: {
        // If enemy sees player within attack range, strike immediately
        if (perception.canSee && distToPlayer <= this.config.attackRange && this.attackCooldownTimer <= 0) {
          this._enterAttackState()
          break
        }

        const isCloseCombatInvestigate =
          this.type === ENEMY_TYPES.STALKER &&
          distToPlayer <= Math.max(this.config.attackRange * 1.5, (this.config.closeProximityRange || 2.0))

        if (perception.canSee && !isHidden && (this._stuckRecoveryTimer <= 0 || isCloseCombatInvestigate)) {
          this._stuckRecoveryTimer = 0
          this.state = ENEMY_STATES.CHASE
          this.repathCooldown = 0
          this._needsImmediateRepath = true
          break
        }

        // Hunters actively re-focus on fresh heard sounds while already investigating
        if (this.type === ENEMY_TYPES.HUNTER && perception.canHear && perception.heardCell) {
          const hCell = perception.heardCell
          if (
            !this.investigateTarget ||
            hCell.row !== this.investigateTarget.row ||
            hCell.col !== this.investigateTarget.col
          ) {
            this.investigateTarget = hCell
            this._tryNavigateToCell(hCell, { runtimeOptions, urgent: true })
          }
        }

        const rig = this.mesh?.userData?.rig
        if (rig?.headPivot) {
          rig.headPivot.rotation.y += (0 - rig.headPivot.rotation.y) * (1 - Math.exp(-8 * delta))
        }

        if (this.currentPathWaypoints.length === 0 && this.investigateTarget) {
          const curCell = this.getGridCell()
          if (curCell && (curCell.row !== this.investigateTarget.row || curCell.col !== this.investigateTarget.col)) {
            const planned = this._tryNavigateToCell(this.investigateTarget, { runtimeOptions, urgent: true })
            if (!planned) {
              this.state = ENEMY_STATES.SEARCH
              this.searchTimer = this.config.searchDuration
              break
            }
          }
        }

        const moveRes = this._moveAlongPath(
          this.config.investigateSpeed * this.speedMultiplier,
          delta
        )
        if (moveRes.arrived) {
          // Arrived at investigation spot -> search area
          this.state = ENEMY_STATES.SEARCH
          this.searchTimer = this.config.searchDuration
        }
        break
      }

      case ENEMY_STATES.SEARCH: {
        if (perception.canSee && distToPlayer <= this.config.attackRange && this.attackCooldownTimer <= 0) {
          this._enterAttackState()
          break
        }

        const isCloseCombatSearch =
          this.type === ENEMY_TYPES.STALKER &&
          distToPlayer <= Math.max(this.config.attackRange * 1.5, (this.config.closeProximityRange || 2.0))

        if (perception.canSee && !isHidden && (this._stuckRecoveryTimer <= 0 || isCloseCombatSearch)) {
          this._stuckRecoveryTimer = 0
          this.state = ENEMY_STATES.CHASE
          this.repathCooldown = 0
          this._needsImmediateRepath = true
          break
        }

        this._dampLimbs(delta)

        this.searchTimer -= delta

        // Sweep head sensor back and forth smoothly while searching
        const rig = this.mesh?.userData?.rig
        if (rig?.headPivot) {
          const sweepSpeed = this.type === ENEMY_TYPES.HUNTER ? 5.6 : 3.8
          const sweepAmp = (this.type === ENEMY_TYPES.HUNTER ? 0.92 : 0.65) * motionScale
          const targetHeadY = Math.sin(this.searchTimer * sweepSpeed) * sweepAmp
          rig.headPivot.rotation.y +=
            (targetHeadY - rig.headPivot.rotation.y) * (1 - Math.exp(-8 * delta))
        }

        if (this.searchTimer <= 0) {
          this.state = ENEMY_STATES.PATROL
          this.currentPathWaypoints = []
          this.currentPathIndex = 0
        }
        break
      }

      case ENEMY_STATES.IDLE: {
        if (perception.canSee && distToPlayer <= this.config.attackRange && this.attackCooldownTimer <= 0) {
          this._enterAttackState()
          break
        }

        if (perception.canSee) {
          this.awareness += delta / this.config.detectionDelay
          if (this.awareness >= 1.0) {
            this.state = ENEMY_STATES.CHASE
            this.repathCooldown = 0
            this._needsImmediateRepath = true
            break
          }
        } else if (perception.canHear) {
          const soundCell =
            perception.heardCell ||
            playerContext.playerGridCell ||
            worldToGrid(playerContext.playerWorldPos.x, playerContext.playerWorldPos.z, this.maze)
          if (soundCell) {
            this.state = ENEMY_STATES.INVESTIGATE
            this.investigateTarget = soundCell
            this._tryNavigateToCell(soundCell, { runtimeOptions, urgent: true })
            break
          }
        } else {
          this.awareness = Math.max(0, this.awareness - delta * 1.5)
        }

        this._dampLimbs(delta)
        this.idleTimer -= delta

        if (this.idleTimer <= 0) {
          this.state = ENEMY_STATES.PATROL
          if (this.patrolRoute.length > 0) {
            this.currentPatrolIndex = (this.currentPatrolIndex + 1) % this.patrolRoute.length
            this._tryNavigateToCell(this.patrolRoute[this.currentPatrolIndex], {
              runtimeOptions,
              urgent: false,
            })
          }
        }
        break
      }

      case ENEMY_STATES.PATROL:
      default: {
        if (perception.canSee && distToPlayer <= this.config.attackRange && this.attackCooldownTimer <= 0) {
          this._enterAttackState()
          break
        }

        if (perception.canSee) {
          this.awareness += delta / this.config.detectionDelay
          if (this.awareness >= 1.0) {
            this.state = ENEMY_STATES.CHASE
            this.repathCooldown = 0
            this._needsImmediateRepath = true
            break
          }
        } else if (perception.canHear) {
          const soundCell =
            perception.heardCell ||
            playerContext.playerGridCell ||
            worldToGrid(playerContext.playerWorldPos.x, playerContext.playerWorldPos.z, this.maze)
          if (soundCell) {
            this.state = ENEMY_STATES.INVESTIGATE
            this.investigateTarget = soundCell
            this._tryNavigateToCell(soundCell, { runtimeOptions, urgent: true })
            break
          }
        } else {
          this.awareness = Math.max(0, this.awareness - delta * 1.5)
        }

        // Hunters scan slightly side-to-side while stalking corridors (smoothly damped)
        const rig = this.mesh?.userData?.rig
        if (rig?.headPivot) {
          const targetHeadY =
            this.type === ENEMY_TYPES.HUNTER
              ? Math.sin(this.stridePhase * 0.5) * 0.35 * motionScale
              : 0
          rig.headPivot.rotation.y +=
            (targetHeadY - rig.headPivot.rotation.y) * (1 - Math.exp(-8 * delta))
        }

        let awaitingDeferredPatrolPath = false
        if (this.currentPathWaypoints.length === 0 && this.patrolRoute.length > 0) {
          const targetPatrol = this.patrolRoute[this.currentPatrolIndex]
          if (!targetPatrol || !isCellWalkable(targetPatrol.row, targetPatrol.col, this.maze)) {
            if (this.patrolRoute.length > 1) {
              this.currentPatrolIndex = (this.currentPatrolIndex + 1) % this.patrolRoute.length
              this._failedNavAttempts = 0
            }
          } else {
            const curCell = this.getGridCell()
            const alreadyAtTarget =
              curCell &&
              curCell.row === targetPatrol.row &&
              curCell.col === targetPatrol.col
            if (!alreadyAtTarget) {
              const planned = this._tryNavigateToCell(targetPatrol, {
                runtimeOptions,
                urgent: false,
              })
              if (!planned && this.currentPathWaypoints.length === 0) {
                if (this._failedNavAttempts >= 2 && this.patrolRoute.length > 1) {
                  this.currentPatrolIndex = (this.currentPatrolIndex + 1) % this.patrolRoute.length
                  this._failedNavAttempts = 0
                } else {
                  awaitingDeferredPatrolPath = true
                }
              }
            } else {
              this.currentPatrolIndex = (this.currentPatrolIndex + 1) % this.patrolRoute.length
            }
          }
        }

        if (awaitingDeferredPatrolPath) {
          this._dampLimbs(delta)
        } else {
          const moveRes = this._moveAlongPath(
            this.config.patrolSpeed * this.speedMultiplier,
            delta
          )
          if (moveRes.arrived) {
            this.state = ENEMY_STATES.IDLE
            this.idleTimer = this.config.idleDuration
            this.currentPathWaypoints = []
            this.currentPathIndex = 0
          }
        }
        break
      }
    }

    // Keep eye sensor light and color synced with AI state
    updateEnemyVisualState(this.mesh, this.state, {
      stunned: this.isStunned,
      slowed: this.isTimeSlowed,
    })
    this._skipFarVisualArticulation = false

    return {
      attackHit,
      state: this.state,
      enemyType: this.type,
      worldPos: { ...this.worldPos },
      isStunned: this.isStunned,
      isTimeSlowed: this.isTimeSlowed,
      speedMultiplier: this.speedMultiplier,
      isWatchersEyeRevealed: this.isWatchersEyeRevealed,
    }
  }

  dispose() {
    if (this.isDisposed) return false
    this.isDisposed = true

    this.resetAttackState()

    if (this.mesh) {
      disposeEnemy(this.mesh)
      this.mesh = null
    }

    this.maze = null
    this.patrolRoute = []
    this.currentPathWaypoints = []
    this.lastKnownPlayerPos = null
    this.lastKnownPlayerCell = null
    this.investigateTarget = null

    return true
  }
}

