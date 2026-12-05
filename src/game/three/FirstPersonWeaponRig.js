import * as THREE from 'three'
import { buildArmSegmentGeometries } from './playerGeometry.js'
import {
  PLAYER_MATERIAL_SPECS,
  getPlayerTextureSet,
  releasePlayerTexturePreset,
  resolvePlayerTextureQualityPreset,
  retainPlayerTexturePreset,
} from './playerTextures.js'
import { buildFlareGun } from './buildFlareGun.js'
import {
  WEAPON_STATES,
  evaluateFlareReloadTimeline,
} from '../mechanics/flareGunConfig.js'

/**
 * Uniform camera-space presentation scale for the first-person foreground rig.
 * Keeps the weapon & gloved hands strictly beyond `camera.near` (0.10m) AND
 * strictly inside `PLAYER_RADIUS` (0.34m) so the gun never clips the near
 * plane or corridor walls while preserving exact 1:1 perspective proportions.
 */
export const FP_WEAPON_CAMERA_SCALE = 0.38

/**
 * Exact right-wrist socket transform derived from `buildArmSegmentGeometries(+1)`
 * so the procedural flare gun grip sits identically inside the curled gloved palm
 * in both first-person and third-person views.
 */
export const WEAPON_RIGHT_WRIST_SOCKET_POS = Object.freeze({
  x: -0.018,
  y: -0.085,
  z: -0.014,
})
export const WEAPON_RIGHT_WRIST_SOCKET_ROT = Object.freeze({
  x: -Math.PI / 2,
  y: 0,
  z: 0,
})

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

function smoothstep01(t) {
  const c = clamp(t, 0, 1)
  return c * c * (3 - 2 * c)
}

function easeOutCubic(t) {
  const c = clamp(t, 0, 1)
  const inv = 1 - c
  return 1 - inv * inv * inv
}

function createRigSurfaceMaterial(spec, textureSet) {
  const texEntry =
    spec.textureKey && textureSet ? textureSet[spec.textureKey] : null
  const params = {
    color: spec.color,
    roughness: spec.roughness,
    metalness: spec.metalness,
    envMapIntensity: spec.envMapIntensity,
  }
  if (texEntry) {
    params.map = texEntry.map
    params.bumpMap = texEntry.bumpMap
    params.bumpScale = spec.bumpScale || 0
    params.roughnessMap = texEntry.roughnessMap
  }
  if (spec.sheen) {
    params.sheen = spec.sheen
    params.sheenRoughness = spec.sheenRoughness ?? 0.75
    params.sheenColor = new THREE.Color(spec.sheenColor ?? spec.color)
  }
  return new THREE.MeshPhysicalMaterial(params)
}

/**
 * Camera-anchored first-person foreground weapon and explorer-arm rig.
 *
 * Hierarchy:
 *   fpWeaponRoot (attached to camera, scaled by FP_WEAPON_CAMERA_SCALE)
 *     ├── fpRightArmPivot (wrist-centered anchor)
 *     │     ├── fp-right-forearm (explorer jacket sleeve)
 *     │     ├── fp-right-hand (explorer leather glove)
 *     │     └── rightWeaponSocket -> flareGun.root
 *     └── fpLeftArmPivot (wrist-centered support anchor)
 *           ├── fp-left-forearm (explorer jacket sleeve)
 *           ├── fp-left-hand (explorer leather glove)
 *           └── leftSupportSocket (ready for ADS support & Prompt 4 reload)
 */
export class FirstPersonWeaponRig {
  constructor(options = {}) {
    this.isDisposed = false
    this._textureOwnerToken = Symbol('fp-weapon-rig')
    this._qualityPreset = retainPlayerTexturePreset(
      options?.qualityPreset || 'high',
      this._textureOwnerToken
    )
    const textureSet = getPlayerTextureSet({ qualityPreset: this._qualityPreset })

    this._ownedGeometries = []
    this._ownedMaterials = []

    this._jacketMaterial = createRigSurfaceMaterial(
      PLAYER_MATERIAL_SPECS.jacket,
      textureSet
    )
    this._gloveMaterial = createRigSurfaceMaterial(
      PLAYER_MATERIAL_SPECS.gloves,
      textureSet
    )
    this._ownedMaterials.push(this._jacketMaterial, this._gloveMaterial)

    // Root anchored to camera at origin with uniform camera-space scale
    this.root = new THREE.Group()
    this.root.name = 'fp-weapon-root'
    this.root.scale.setScalar(FP_WEAPON_CAMERA_SCALE)
    this.root.visible = false

    // Build exact explorer arm geometries matching buildPlayer.js
    const rightSegs = buildArmSegmentGeometries(1)
    const leftSegs = buildArmSegmentGeometries(-1)
    // Dispose unused upper-arm & hardware segments immediately (zero leak)
    rightSegs.upperArm?.dispose?.()
    rightSegs.hardware?.dispose?.()
    leftSegs.upperArm?.dispose?.()
    leftSegs.hardware?.dispose?.()
    this._ownedGeometries.push(
      rightSegs.forearm,
      rightSegs.hand,
      leftSegs.forearm,
      leftSegs.hand
    )

    // --- Right Arm + Weapon Anchor (wrist-centered) ---
    this.rightArmPivot = new THREE.Group()
    this.rightArmPivot.name = 'fp-right-arm-pivot'
    this.root.add(this.rightArmPivot)

    const rightForearmMesh = new THREE.Mesh(rightSegs.forearm, this._jacketMaterial)
    rightForearmMesh.name = 'fp-right-forearm'
    // Exact inverse of rightWristPivot offset (+0.004, -0.245, -0.005)
    rightForearmMesh.position.set(-0.004, 0.245, 0.005)
    rightForearmMesh.castShadow = false
    rightForearmMesh.receiveShadow = true
    rightForearmMesh.frustumCulled = false
    this.rightArmPivot.add(rightForearmMesh)

    const rightHandMesh = new THREE.Mesh(rightSegs.hand, this._gloveMaterial)
    rightHandMesh.name = 'fp-right-hand'
    rightHandMesh.castShadow = false
    rightHandMesh.receiveShadow = true
    rightHandMesh.frustumCulled = false
    this.rightArmPivot.add(rightHandMesh)

    this.rightWeaponSocket = new THREE.Group()
    this.rightWeaponSocket.name = 'fp-right-weapon-socket'
    this.rightWeaponSocket.position.set(
      WEAPON_RIGHT_WRIST_SOCKET_POS.x,
      WEAPON_RIGHT_WRIST_SOCKET_POS.y,
      WEAPON_RIGHT_WRIST_SOCKET_POS.z
    )
    this.rightWeaponSocket.rotation.set(
      WEAPON_RIGHT_WRIST_SOCKET_ROT.x,
      WEAPON_RIGHT_WRIST_SOCKET_ROT.y,
      WEAPON_RIGHT_WRIST_SOCKET_ROT.z
    )
    this.rightArmPivot.add(this.rightWeaponSocket)

    this.flareGun = buildFlareGun({
      namePrefix: 'fp-flare-gun',
      castShadow: false,
      receiveShadow: true,
      chamberShellVisible: true,
    })
    this.flareGun.root.traverse((obj) => {
      if (obj && obj.isMesh) {
        obj.frustumCulled = false
      }
    })
    this.rightWeaponSocket.add(this.flareGun.root)

    // --- Left Support Arm (wrist-centered, rises into two-handed ADS grip & Prompt 4 reload) ---
    this.leftArmPivot = new THREE.Group()
    this.leftArmPivot.name = 'fp-left-arm-pivot'
    this.root.add(this.leftArmPivot)

    const leftForearmMesh = new THREE.Mesh(leftSegs.forearm, this._jacketMaterial)
    leftForearmMesh.name = 'fp-left-forearm'
    // Exact inverse of leftWristPivot offset (-0.004, -0.245, -0.005)
    leftForearmMesh.position.set(0.004, 0.245, 0.005)
    leftForearmMesh.castShadow = false
    leftForearmMesh.receiveShadow = true
    leftForearmMesh.frustumCulled = false
    this.leftArmPivot.add(leftForearmMesh)

    const leftHandMesh = new THREE.Mesh(leftSegs.hand, this._gloveMaterial)
    leftHandMesh.name = 'fp-left-hand'
    leftHandMesh.castShadow = false
    leftHandMesh.receiveShadow = true
    leftHandMesh.frustumCulled = false
    this.leftArmPivot.add(leftHandMesh)

    // Prepared for Prompt 4 spare-shell handling during manual reload
    this.leftSupportSocket = new THREE.Group()
    this.leftSupportSocket.name = 'fp-left-support-socket'
    this.leftSupportSocket.position.set(0.018, -0.085, -0.014)
    this.leftSupportSocket.rotation.set(-Math.PI / 2, 0, 0)
    this.leftArmPivot.add(this.leftSupportSocket)

    // Internal smoothed pose channels (zero per-frame allocations)
    this._breathPhase = 0
    this._swayYaw = 0
    this._swayPitch = 0
    this._lastCamYaw = null
    this._lastCamPitch = null
    this._drawBlend = 0
    this._sprintLowerBlend = 0
    this._reloadSample = {}

    this._applyPose(0, 0, 0, 0, 0, 0, 0, true, false, null)
  }

  /**
   * Synchronizes explorer arm texture quality when graphics settings change.
   */
  syncQualityPreset(qualityPreset) {
    if (this.isDisposed) return false
    const nextPreset = resolvePlayerTextureQualityPreset(qualityPreset)
    if (nextPreset === this._qualityPreset) return false

    const prevPreset = this._qualityPreset
    retainPlayerTexturePreset(nextPreset, this._textureOwnerToken)
    this._qualityPreset = nextPreset
    const textureSet = getPlayerTextureSet({ qualityPreset: nextPreset })

    const applyEntry = (mat, spec) => {
      const entry = spec.textureKey ? textureSet[spec.textureKey] : null
      if (!mat || !entry) return
      mat.map = entry.map
      mat.bumpMap = entry.bumpMap
      mat.roughnessMap = entry.roughnessMap
      mat.needsUpdate = true
    }
    applyEntry(this._jacketMaterial, PLAYER_MATERIAL_SPECS.jacket)
    applyEntry(this._gloveMaterial, PLAYER_MATERIAL_SPECS.gloves)

    if (prevPreset && prevPreset !== nextPreset) {
      releasePlayerTexturePreset(this._textureOwnerToken, prevPreset)
    }
    return true
  }

  setVisible(visible) {
    if (this.isDisposed) return
    const next = Boolean(visible)
    if (this.root.visible !== next) {
      this.root.visible = next
      if (!next) {
        this._lastCamYaw = null
        this._lastCamPitch = null
      }
    }
  }

  isVisible() {
    return !this.isDisposed && Boolean(this.root.visible)
  }

  reset(chamberLoaded = false) {
    if (this.isDisposed) return
    this._breathPhase = 0
    this._swayYaw = 0
    this._swayPitch = 0
    this._lastCamYaw = null
    this._lastCamPitch = null
    this._drawBlend = 0
    this._sprintLowerBlend = 0
    this.flareGun?.resetReloadVisuals?.(Boolean(chamberLoaded))
    this.flareGun?.setActionState?.(0, 0)
  }

  /**
   * Updates first-person foreground arms & flare gun pose from authoritative
   * engine weapon state, recoil channel, and locomotion telemetry.
   * Zero per-frame allocations.
   */
  update(delta, state = null) {
    if (this.isDisposed || !state) return
    const dt = Number.isFinite(delta) && delta > 0 ? Math.min(delta, 0.1) : 0
    const reducedMotion = Boolean(state.reducedMotion)

    const weaponState = state.weaponState || WEAPON_STATES.EMPTY_HANDS
    const transitionProgress = Number.isFinite(state.transitionProgress)
      ? clamp(state.transitionProgress, 0, 1)
      : 0
    const aimWeight = smoothstep01(
      Number.isFinite(state.aimWeight) ? state.aimWeight : 0
    )
    const recoilWeight = clamp(
      Number.isFinite(state.recoilWeight) ? state.recoilWeight : 0,
      0,
      1
    )
    const chamberLoaded =
      typeof state.chamberLoaded === 'boolean' ? state.chamberLoaded : true

    // Authoritative draw/holster presentation curve
    let drawFactor = 0
    if (weaponState === WEAPON_STATES.DRAWING) {
      drawFactor = easeOutCubic(transitionProgress)
    } else if (weaponState === WEAPON_STATES.HOLSTERING) {
      drawFactor = 1 - smoothstep01(transitionProgress)
    } else if (
      weaponState === WEAPON_STATES.READY ||
      weaponState === WEAPON_STATES.AIMING ||
      weaponState === WEAPON_STATES.RELOADING
    ) {
      drawFactor = 1
    }
    this._drawBlend = drawFactor

    // Idle breathing + locomotion bob synced to PlayerAnimator stride phase
    this._breathPhase = (this._breathPhase + dt * 1.65) % (Math.PI * 2)
    const speedNorm = clamp(
      Number.isFinite(state.actualSpeed) ? state.actualSpeed / 4.2 : 0,
      0,
      1.35
    )
    const isSprinting = Boolean(state.isSprinting) && speedNorm > 0.45 && aimWeight < 0.25
    const targetSprint = isSprinting ? 1 : 0
    if (dt > 0) {
      const sprintAlpha = 1 - Math.exp(-10 * dt)
      this._sprintLowerBlend += (targetSprint - this._sprintLowerBlend) * sprintAlpha
    } else {
      this._sprintLowerBlend = targetSprint
    }

    // Subtle look-turn inertia sway (disabled under reducedMotion)
    const camYaw = Number.isFinite(state.cameraYaw) ? state.cameraYaw : null
    const camPitch = Number.isFinite(state.cameraPitch) ? state.cameraPitch : null
    if (!reducedMotion && camYaw !== null && camPitch !== null && dt > 0) {
      if (this._lastCamYaw !== null && this._lastCamPitch !== null) {
        const dYaw = Math.atan2(
          Math.sin(camYaw - this._lastCamYaw),
          Math.cos(camYaw - this._lastCamYaw)
        )
        const dPitch = camPitch - this._lastCamPitch
        const swayGain = lerp(1.0, 0.32, aimWeight)
        this._swayYaw = clamp(this._swayYaw - dYaw * 0.22 * swayGain, -0.055, 0.055)
        this._swayPitch = clamp(
          this._swayPitch - dPitch * 0.18 * swayGain,
          -0.04,
          0.04
        )
      }
      this._lastCamYaw = camYaw
      this._lastCamPitch = camPitch
      const decay = Math.exp(-12 * dt)
      this._swayYaw *= decay
      this._swayPitch *= decay
    } else {
      this._swayYaw = 0
      this._swayPitch = 0
      this._lastCamYaw = camYaw
      this._lastCamPitch = camPitch
    }

    const stridePhase = Number.isFinite(state.stridePhase) ? state.stridePhase : 0
    const isReloading =
      weaponState === WEAPON_STATES.RELOADING || Boolean(state.isReloading)
    const reloadProgress = Number.isFinite(state.reloadProgress)
      ? clamp(state.reloadProgress, 0, 1)
      : 0

    let reloadSample = null
    if (isReloading) {
      reloadSample = evaluateFlareReloadTimeline(reloadProgress, this._reloadSample)
      this.flareGun.applyReloadVisuals(reloadSample, chamberLoaded)
      // Hammer rests safe/uncocked during break-action reload until locked
      const lockCock = reloadSample.hasCommittedVisual
        ? (1 - reloadSample.barrelBreak) * 0.65
        : 0
      this.flareGun.setActionState(lockCock, 0)
    } else {
      this.flareGun.resetReloadVisuals(chamberLoaded)
      // Subtle hammer/trigger feedback on accepted shot
      const triggerPull = clamp(recoilWeight * 1.4, 0, 1)
      const hammerCock = chamberLoaded ? (1 - clamp(recoilWeight * 1.6, 0, 1)) * 0.65 : 0
      this.flareGun.setActionState(hammerCock, triggerPull)
    }

    this._applyPose(
      drawFactor,
      aimWeight,
      recoilWeight,
      speedNorm,
      stridePhase,
      this._sprintLowerBlend,
      this._breathPhase,
      reducedMotion,
      isReloading,
      reloadSample
    )
  }

  _applyPose(
    drawFactor,
    aimWeight,
    recoilWeight,
    speedNorm,
    stridePhase,
    sprintBlend,
    breathPhase,
    reducedMotion,
    isReloading = false,
    reloadSample = null
  ) {
    const motionScale = reducedMotion ? 0.12 : 1.0
    const reloadEnv =
      isReloading && reloadSample ? clamp(reloadSample.reloadEnvelope || 0, 0, 1) : 0
    const swayDamp = lerp(1.0, 0.24, Math.max(aimWeight, reloadEnv * 0.7)) * motionScale

    // Idle breathing + walk/sprint bob
    const breathY = Math.sin(breathPhase) * 0.0045 * swayDamp
    const breathX = Math.cos(breathPhase * 0.5) * 0.0022 * swayDamp
    const strideBobX = Math.cos(stridePhase) * 0.011 * speedNorm * swayDamp
    const strideBobY = Math.abs(Math.sin(stridePhase)) * -0.013 * speedNorm * swayDamp
    const strideRoll = Math.cos(stridePhase) * 0.022 * speedNorm * swayDamp

    // -------------------------------------------------------------------------
    // Right Hand + Flare Gun Pose
    // Note: in `rightArmPivot`, rotation.x = +PI/2 points gun barrel straight
    // along camera -Z with sights aligned at +Y.
    // -------------------------------------------------------------------------
    // Hip / Ready position (classic grounded lower-right survival carry)
    const readyX = 0.205
    const readyY = -0.228
    const readyZ = -0.375
    const readyPitch = Math.PI / 2 - 0.055
    const readyYaw = 0.065
    const readyRoll = -0.055

    // Raised ADS position: +0.018 cancels the -0.018 rightWeaponSocket X offset
    // so the iron sights & barrel axis sit dead-center on the center crosshair!
    const adsX = 0.018
    const adsY = -0.114
    const adsZ = -0.335
    const adsPitch = Math.PI / 2
    const adsYaw = 0.0
    const adsRoll = 0.0

    // Sprint-carry slight low cant (blends out immediately when aiming)
    const sprintX = 0.025 * sprintBlend * (1 - aimWeight)
    const sprintY = -0.042 * sprintBlend * (1 - aimWeight)
    const sprintZ = 0.02 * sprintBlend * (1 - aimWeight)
    const sprintPitch = -0.16 * sprintBlend * (1 - aimWeight)
    const sprintYaw = 0.22 * sprintBlend * (1 - aimWeight)
    const sprintRoll = -0.14 * sprintBlend * (1 - aimWeight)

    // Active carry pose (ready <-> ADS, suppressed cleanly during reload)
    const sprintAtten = (1 - aimWeight) * (1 - reloadEnv)
    let rx = lerp(readyX, adsX, aimWeight) + sprintX * (1 - reloadEnv)
    let ry = lerp(readyY, adsY, aimWeight) + sprintY * (1 - reloadEnv)
    let rz = lerp(readyZ, adsZ, aimWeight) + sprintZ * (1 - reloadEnv)
    let rPitch = lerp(readyPitch, adsPitch, aimWeight) + sprintPitch * (1 - reloadEnv)
    let rYaw = lerp(readyYaw, adsYaw, aimWeight) + sprintYaw * (1 - reloadEnv)
    let rRoll = lerp(readyRoll, adsRoll, aimWeight) + sprintRoll * (1 - reloadEnv)
    void sprintAtten

    // Break-action reload presentation pose for right hand: brings the receiver
    // slightly closer and canted inward so the latch, open breech, spent shell,
    // spare shell insertion, and lock-close are unmistakably readable.
    if (reloadEnv > 1e-4 && reloadSample) {
      const bOpen = reloadSample.barrelBreak || 0
      const lockImpulse = (reloadSample.lockSnap || 0) * (reducedMotion ? 0.4 : 1.0)
      const relX = 0.088
      const relY = -0.172 - bOpen * 0.016 + lockImpulse * 0.012
      const relZ = -0.308 + lockImpulse * 0.008
      const relPitch = Math.PI / 2 + 0.075 - bOpen * 0.055 + lockImpulse * 0.095
      const relYaw = 0.34
      const relRoll = 0.38 - lockImpulse * 0.06

      rx = lerp(rx, relX, reloadEnv)
      ry = lerp(ry, relY, reloadEnv)
      rz = lerp(rz, relZ, reloadEnv)
      rPitch = lerp(rPitch, relPitch, reloadEnv)
      rYaw = lerp(rYaw, relYaw, reloadEnv)
      rRoll = lerp(rRoll, relRoll, reloadEnv)
    }

    // Holstered / Draw-origin pose (smoothly rises from below foreground)
    const holsterX = 0.26
    const holsterY = -0.58
    const holsterZ = -0.22
    const holsterPitch = Math.PI / 2 - 0.85
    const holsterYaw = 0.18
    const holsterRoll = -0.24

    rx = lerp(holsterX, rx, drawFactor)
    ry = lerp(holsterY, ry, drawFactor)
    rz = lerp(holsterZ, rz, drawFactor)
    rPitch = lerp(holsterPitch, rPitch, drawFactor)
    rYaw = lerp(holsterYaw, rYaw, drawFactor)
    rRoll = lerp(holsterRoll, rRoll, drawFactor)

    // Physical firing recoil kick (immediate upward pitch + backward Z impulse)
    const recoilScale = reducedMotion ? 0.45 : 1.0
    const kickPitch = lerp(0.27, 0.17, aimWeight) * recoilWeight * recoilScale
    const kickBackZ = lerp(0.044, 0.032, aimWeight) * recoilWeight * recoilScale
    const kickUpY = lerp(0.02, 0.013, aimWeight) * recoilWeight * recoilScale
    const kickRoll = -0.05 * recoilWeight * recoilScale * (1 - aimWeight * 0.5)

    this.rightArmPivot.position.set(
      rx + breathX + strideBobX + this._swayYaw * 0.55,
      ry + breathY + strideBobY + kickUpY + this._swayPitch * 0.45,
      rz + kickBackZ
    )
    this.rightArmPivot.rotation.set(
      rPitch + kickPitch + this._swayPitch * 0.65,
      rYaw + this._swayYaw * 0.85,
      rRoll + strideRoll + kickRoll
    )

    // -------------------------------------------------------------------------
    // Left Support Hand Pose
    // Rests low at bottom-left during hip carry, sweeps up for two-handed ADS
    // support, and executes the continuous 7-phase break-action reload motion.
    // -------------------------------------------------------------------------
    const leftIdleX = -0.34
    const leftIdleY = -0.52
    const leftIdleZ = -0.2
    const leftIdlePitch = Math.PI / 2 - 0.58
    const leftIdleYaw = -0.28
    const leftIdleRoll = 0.24

    // Two-handed cupped support under right hand/butt during ADS
    const leftAdsX = -0.058
    const leftAdsY = -0.186
    const leftAdsZ = -0.338
    const leftAdsPitch = Math.PI / 2 + 0.14
    const leftAdsYaw = -0.36
    const leftAdsRoll = 0.54

    const leftActiveWeight = clamp(drawFactor * aimWeight * (1 - reloadEnv), 0, 1)
    let lx = lerp(leftIdleX, leftAdsX, leftActiveWeight)
    let ly = lerp(leftIdleY, leftAdsY, leftActiveWeight)
    let lz = lerp(leftIdleZ, leftAdsZ, leftActiveWeight)
    let lPitch = lerp(leftIdlePitch, leftAdsPitch, leftActiveWeight)
    let lYaw = lerp(leftIdleYaw, leftAdsYaw, leftActiveWeight)
    let lRoll = lerp(leftIdleRoll, leftAdsRoll, leftActiveWeight)

    if (reloadEnv > 1e-4 && reloadSample) {
      const t = reloadSample.progress || 0
      // Continuous piecewise-smoothstep waypoints for the left hand across all 7 phases:
      // 0.00-0.14: reach top latch -> 0.14-0.28: nudge barrel open ->
      // 0.28-0.44: extract spent shell -> 0.44-0.51: dip to belt pouch ->
      // 0.51-0.58: bring spare shell behind breech -> 0.58-0.70: push shell into chamber ->
      // 0.70-0.77: drop under barrel -> 0.77-0.88: lift & snap barrel closed -> 0.88-1.00: return
      let rlX
      let rlY
      let rlZ
      let rlPitch
      let rlYaw
      let rlRoll

      if (t < 0.14) {
        // Phase 1: reach & thumb top latch
        const k = smoothstep01(t / 0.14)
        rlX = lerp(-0.18, -0.036, k)
        rlY = lerp(-0.34, -0.112, k)
        rlZ = lerp(-0.26, -0.315, k)
        rlPitch = lerp(Math.PI / 2 - 0.15, Math.PI / 2 + 0.2, k)
        rlYaw = lerp(-0.32, -0.48, k)
        rlRoll = lerp(0.35, 0.72, k)
      } else if (t < 0.28) {
        // Phase 2: guide barrel hinge downward open
        const k = smoothstep01((t - 0.14) / 0.14)
        rlX = lerp(-0.036, -0.052, k)
        rlY = lerp(-0.112, -0.168, k)
        rlZ = lerp(-0.315, -0.358, k)
        rlPitch = lerp(Math.PI / 2 + 0.2, Math.PI / 2 - 0.12, k)
        rlYaw = lerp(-0.48, -0.42, k)
        rlRoll = lerp(0.72, 0.56, k)
      } else if (t < 0.44) {
        // Phase 3: clear/extract spent shell back past exposed breech
        const k = smoothstep01((t - 0.28) / 0.16)
        rlX = lerp(-0.052, -0.072, k)
        rlY = lerp(-0.168, -0.152, k)
        rlZ = lerp(-0.358, -0.262, k)
        rlPitch = lerp(Math.PI / 2 - 0.12, Math.PI / 2 + 0.08, k)
        rlYaw = lerp(-0.42, -0.34, k)
        rlRoll = lerp(0.56, 0.84, k)
      } else if (t < 0.51) {
        // Phase 4a: dip down-left toward pouch to retrieve replacement flare
        const k = smoothstep01((t - 0.44) / 0.07)
        rlX = lerp(-0.072, -0.255, k)
        rlY = lerp(-0.152, -0.445, k)
        rlZ = lerp(-0.262, -0.215, k)
        rlPitch = lerp(Math.PI / 2 + 0.08, Math.PI / 2 - 0.48, k)
        rlYaw = lerp(-0.34, -0.22, k)
        rlRoll = lerp(0.84, 0.34, k)
      } else if (t < 0.58) {
        // Phase 4b: lift replacement flare cleanly up behind exposed breech mouth
        const k = smoothstep01((t - 0.51) / 0.07)
        rlX = lerp(-0.255, -0.044, k)
        rlY = lerp(-0.445, -0.154, k)
        rlZ = lerp(-0.215, -0.258, k)
        rlPitch = lerp(Math.PI / 2 - 0.48, Math.PI / 2 + 0.14, k)
        rlYaw = lerp(-0.22, -0.46, k)
        rlRoll = lerp(0.34, 0.68, k)
      } else if (t < 0.72) {
        // Phase 5: thumb replacement flare straight forward into breech chamber
        const k = smoothstep01((t - 0.58) / 0.12)
        rlX = lerp(-0.044, -0.018, k)
        rlY = lerp(-0.154, -0.142, k)
        rlZ = lerp(-0.258, -0.312, k)
        rlPitch = lerp(Math.PI / 2 + 0.14, Math.PI / 2 + 0.22, k)
        rlYaw = lerp(-0.46, -0.52, k)
        rlRoll = lerp(0.68, 0.76, k)
      } else if (t < 0.78) {
        // Phase 6a: drop left palm beneath the open barrel
        const k = smoothstep01((t - 0.72) / 0.06)
        rlX = lerp(-0.018, -0.048, k)
        rlY = lerp(-0.142, -0.236, k)
        rlZ = lerp(-0.312, -0.376, k)
        rlPitch = lerp(Math.PI / 2 + 0.22, Math.PI / 2 - 0.08, k)
        rlYaw = lerp(-0.52, -0.42, k)
        rlRoll = lerp(0.76, 0.42, k)
      } else {
        // Phase 6b & 7: lift & snap barrel shut, then hold briefly before envelope blends out
        const k = smoothstep01((t - 0.78) / 0.09)
        rlX = lerp(-0.048, -0.032, k)
        rlY = lerp(-0.236, -0.146, k)
        rlZ = lerp(-0.376, -0.356, k)
        rlPitch = lerp(Math.PI / 2 - 0.08, Math.PI / 2 + 0.18, k)
        rlYaw = lerp(-0.42, -0.44, k)
        rlRoll = lerp(0.42, 0.58, k)
      }

      const leftRelBlend = clamp(drawFactor * reloadEnv, 0, 1)
      lx = lerp(lx, rlX, leftRelBlend)
      ly = lerp(ly, rlY, leftRelBlend)
      lz = lerp(lz, rlZ, leftRelBlend)
      lPitch = lerp(lPitch, rlPitch, leftRelBlend)
      lYaw = lerp(lYaw, rlYaw, leftRelBlend)
      lRoll = lerp(lRoll, rlRoll, leftRelBlend)
    }

    this.leftArmPivot.position.set(
      lx + breathX * 0.7 + strideBobX * 0.6 + this._swayYaw * 0.45,
      ly + breathY * 0.7 + strideBobY * 0.6 + kickUpY * 0.75 * leftActiveWeight,
      lz + kickBackZ * 0.85 * leftActiveWeight
    )
    this.leftArmPivot.rotation.set(
      lPitch + kickPitch * 0.75 * leftActiveWeight + this._swayPitch * 0.45,
      lYaw + this._swayYaw * 0.65,
      lRoll + strideRoll * 0.5
    )
  }

  /**
   * Reads the exact world-space origin of the visible first-person flare gun
   * `muzzleAnchor` into `target` without allocating.
   */
  getMuzzleWorldPosition(target) {
    if (this.isDisposed || !this.flareGun || !target) return null
    this.root.updateMatrixWorld(true)
    return this.flareGun.getMuzzleWorldPosition(target, {
      updateWorldMatrix: false,
    })
  }

  dispose() {
    if (this.isDisposed) return false
    this.isDisposed = true

    this.flareGun?.dispose?.()
    this.flareGun = null

    for (let i = 0; i < this._ownedGeometries.length; i += 1) {
      this._ownedGeometries[i]?.dispose?.()
    }
    this._ownedGeometries.length = 0

    for (let i = 0; i < this._ownedMaterials.length; i += 1) {
      this._ownedMaterials[i]?.dispose?.()
    }
    this._ownedMaterials.length = 0

    releasePlayerTexturePreset(this._textureOwnerToken)

    if (this.root?.parent) {
      this.root.parent.remove(this.root)
    }
    this.root = null
    this.rightArmPivot = null
    this.leftArmPivot = null
    this.rightWeaponSocket = null
    this.leftSupportSocket = null
    return true
  }
}
