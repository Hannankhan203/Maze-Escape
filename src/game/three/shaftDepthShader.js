import * as THREE from 'three'

export const ELEVATOR_SHAFT_CONFIG = {
  cutoutHalfSpan: 1.54, // 3.08m x 3.08m opening cleanly inside +/-1.61m coffer bay
  soffitY: 3.6,
  slabTopY: 4.42,
  startShaftTopY: 22.8, // ~19.2m vertical interior above ceiling soffit
  exitShaftTopY: 25.4, // ~21.8m vertical interior above ceiling soffit
  wallOuterHalfSpan: 1.78, // sits strictly above 3.60m soffit, never encroaching corridors
  depthFadeStartY: 4.15,
  depthFadeEndStartY: 22.0,
  depthFadeEndExitY: 24.8,
}

export const ELEVATOR_SHAFT_PALETTE = {
  startConcrete: 0x262422,
  startRustedSteel: 0x613a29,
  startDarkIron: 0x2c3038,
  startRail: 0x5c626b,
  startSheave: 0x4b4744,
  startCable: 0x484d55,
  startRebar: 0x76432e,
  exitConcrete: 0x293950,
  exitSteel: 0x4a5e76,
  exitDarkTrim: 0x232f42,
  exitRail: 0x8694a4,
  exitSheave: 0x6c7c8e,
  exitCable: 0x5d6978,
  exitConduit: 0x5b6d82,
  darkCrown: 0x030508,
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v))
}

function smoothstepUnit(t) {
  const u = clamp(t, 0, 1)
  return u * u * (3 - 2 * u)
}

/**
 * Computes normalized vertical depth visibility factor [minVis .. 1.0] for shaft geometry.
 * Remains full brightness at & below soffit fade start so lower framing stays clearly lit,
 * then decays gradually through the mid/upper shaft into abyssal crown darkness.
 */
export function computeShaftDepthVisibility(
  y,
  fadeStartY = ELEVATOR_SHAFT_CONFIG.depthFadeStartY,
  fadeEndY = ELEVATOR_SHAFT_CONFIG.depthFadeEndExitY,
  minVis = 0.014,
  curvePower = 1.15
) {
  const norm = clamp((y - fadeStartY) / Math.max(0.5, fadeEndY - fadeStartY), 0, 1)
  const falloff = Math.pow(1 - smoothstepUnit(norm), curvePower)
  return Math.max(minVis, falloff)
}

const VERTEX_Y_HOOK = /* glsl */ `
#include <project_vertex>
vec4 shaftWorldPos = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  shaftWorldPos = batchingMatrix * shaftWorldPos;
#endif
#ifdef USE_INSTANCING
  shaftWorldPos = instanceMatrix * shaftWorldPos;
#endif
shaftWorldPos = modelMatrix * shaftWorldPos;
vShaftWorldY = shaftWorldPos.y;
`

/**
 * Applies GPU depth-based vertical darkening to any shaft or moving cab MeshStandardMaterial
 * so all direct, ambient, hemisphere, directional, and specular contributions decay
 * monotonically into cavernous darkness near the top of the shaft without premature mid-shaft crush.
 */
export function applyShaftDepthDarknessShader(
  material,
  {
    fadeStartY = ELEVATOR_SHAFT_CONFIG.depthFadeStartY,
    fadeEndY = ELEVATOR_SHAFT_CONFIG.depthFadeEndExitY,
    minVis = 0.012,
    tintHex = ELEVATOR_SHAFT_PALETTE.darkCrown,
    baseBrightness = 1.0,
    curvePower = 1.15,
  } = {}
) {
  if (!material) return material

  const darkTint = new THREE.Color(tintHex)
  const uniforms = {
    uShaftFadeStartY: { value: fadeStartY },
    uShaftFadeEndY: { value: fadeEndY },
    uShaftMinVis: { value: minVis },
    uShaftDarkTint: { value: new THREE.Vector3(darkTint.r, darkTint.g, darkTint.b) },
    uShaftBaseBrightness: { value: baseBrightness },
    uShaftCurvePower: { value: curvePower },
  }

  material.userData.shaftDepthUniforms = uniforms
  material.userData.shaftDepthConfig = {
    fadeStartY,
    fadeEndY,
    minVis,
    baseBrightness,
    curvePower,
  }

  const prevCompile = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') {
      prevCompile(shader, renderer)
    }
    shader.uniforms.uShaftFadeStartY = uniforms.uShaftFadeStartY
    shader.uniforms.uShaftFadeEndY = uniforms.uShaftFadeEndY
    shader.uniforms.uShaftMinVis = uniforms.uShaftMinVis
    shader.uniforms.uShaftDarkTint = uniforms.uShaftDarkTint
    shader.uniforms.uShaftBaseBrightness = uniforms.uShaftBaseBrightness
    shader.uniforms.uShaftCurvePower = uniforms.uShaftCurvePower

    shader.vertexShader = `varying float vShaftWorldY;\n${shader.vertexShader}`.replace(
      '#include <project_vertex>',
      VERTEX_Y_HOOK
    )

    shader.fragmentShader =
      `varying float vShaftWorldY;
uniform float uShaftFadeStartY;
uniform float uShaftFadeEndY;
uniform float uShaftMinVis;
uniform vec3 uShaftDarkTint;
uniform float uShaftBaseBrightness;
uniform float uShaftCurvePower;
` +
      shader.fragmentShader
        .replace(
          '#include <tonemapping_fragment>',
          /* glsl */ `
float shaftNorm = clamp((vShaftWorldY - uShaftFadeStartY) / max(0.5, uShaftFadeEndY - uShaftFadeStartY), 0.0, 1.0);
float shaftSmooth = shaftNorm * shaftNorm * (3.0 - 2.0 * shaftNorm);
float shaftVis = max(uShaftMinVis, pow(max(0.0, 1.0 - shaftSmooth), uShaftCurvePower));
vec3 shaftBaseLit = gl_FragColor.rgb * uShaftBaseBrightness;
gl_FragColor.rgb = mix(uShaftDarkTint, shaftBaseLit, shaftVis);
#include <tonemapping_fragment>
`
        )
        .replace(
          '#include <fog_fragment>',
          /* glsl */ `
#include <fog_fragment>
float shaftCrownSuppress = smoothstep(0.88, 0.995, shaftNorm);
gl_FragColor.rgb = mix(gl_FragColor.rgb, uShaftDarkTint, shaftCrownSuppress * 0.92);
`
        )
  }

  material.customProgramCacheKey = () => 'elevator-shaft-depth-v3'
  material.needsUpdate = true
  return material
}
