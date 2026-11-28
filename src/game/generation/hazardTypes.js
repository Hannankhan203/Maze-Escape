export const HAZARD_TYPES = Object.freeze({
  CEILING_COLLAPSE: 'ceiling_collapse',
  ROTTEN_FURNITURE_COLLAPSE: 'rotten_furniture_collapse',
  FALLING_PIPES_FIXTURES: 'falling_pipes_fixtures',
  STEAM_PIPE_BURST: 'steam_pipe_burst',
  EXPOSED_ELECTRICAL_WIRING: 'exposed_electrical_wiring',
  COLLAPSING_FLOOR_GRATE: 'collapsing_floor_grate',
  WALL_COLLAPSE: 'wall_collapse',
  FALLING_WATER_TANK: 'falling_water_tank',
  FALLING_SUSPENDED_MACHINERY: 'falling_suspended_machinery',
  VENTILATION_DUCT_COLLAPSE: 'ventilation_duct_collapse',
})

export const STANDARD_HAZARD_TYPES = Object.freeze([
  HAZARD_TYPES.CEILING_COLLAPSE,
  HAZARD_TYPES.ROTTEN_FURNITURE_COLLAPSE,
  HAZARD_TYPES.FALLING_PIPES_FIXTURES,
  HAZARD_TYPES.STEAM_PIPE_BURST,
  HAZARD_TYPES.EXPOSED_ELECTRICAL_WIRING,
  HAZARD_TYPES.COLLAPSING_FLOOR_GRATE,
  HAZARD_TYPES.WALL_COLLAPSE,
  HAZARD_TYPES.FALLING_WATER_TANK,
  HAZARD_TYPES.FALLING_SUSPENDED_MACHINERY,
  HAZARD_TYPES.VENTILATION_DUCT_COLLAPSE,
])

export const STANDARD_HAZARD_COUNT = STANDARD_HAZARD_TYPES.length

export const WALL_COLLAPSE_CONSTANTS = Object.freeze({
  sectionHalfWidth: 1.02,
  sectionHeight: 2.38,
  slabWidth: 0.94,
  slabHeight: 1.04,
  slabThickness: 0.044,
  impactLocalZ: -0.92,
  impactLocalY: 0.95,
  dangerHalfW: 1.66,
  dangerMinLocalZ: -2.04,
  dangerMaxLocalZ: 0.24,
  aftermathLocalZ: -1.24,
  aftermathHalfW: 1.64,
  aftermathHalfD: 0.76,
  aftermathClusters: Object.freeze([
    Object.freeze({
      idSuffix: 'aftermath-rubble',
      localX: 0,
      localZ: -1.24,
      halfW: 1.64,
      halfD: 0.76,
      yawOffset: 0,
    }),
    Object.freeze({
      idSuffix: 'aftermath-rubble-front-left',
      localX: -0.58,
      localZ: -0.22,
      halfW: 0.9,
      halfD: 0.44,
      yawOffset: 0,
    }),
    Object.freeze({
      idSuffix: 'aftermath-rubble-front-right',
      localX: 0.58,
      localZ: -0.22,
      halfW: 0.92,
      halfD: 0.44,
      yawOffset: 0,
    }),
  ]),
  decoyLayerName: 'maze-wall-collapse-decoys',
})

