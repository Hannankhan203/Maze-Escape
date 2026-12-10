import { FLARE_AMMO_PICKUP_REWARD } from './flareGunConfig.js'

export const COLLECTIBLE_TYPES = {
  HEALTH_CAPSULE: 'health_capsule',
  SOUL_SHARDS: 'soul_shards',
  SPECTRAL_COMPASS: 'spectral_compass',
  PHANTOM_VEIL: 'phantom_veil',
  ENERGY_CELL: 'energy_cell',
  WARDING_CHARM: 'warding_charm',
  TIME_FRAGMENT: 'time_fragment',
  WATCHERS_EYE: 'watchers_eye',
  ECHO_PULSE: 'echo_pulse',
  SPIRIT_LANTERN: 'spirit_lantern',
  ECHO_REVEAL: 'echo_reveal',
  FLARE_AMMO: 'flare_ammo',
}

export const KEYCARD_COLLECTIBLE_TYPE = 'resonance_keycard'

export const PERMANENT_COLLECTIBLE_CATEGORIES = Object.freeze([
  COLLECTIBLE_TYPES.SOUL_SHARDS,
  COLLECTIBLE_TYPES.HEALTH_CAPSULE,
  KEYCARD_COLLECTIBLE_TYPE,
  COLLECTIBLE_TYPES.ECHO_REVEAL,
])

export const OPTIONAL_COLLECTIBLE_CATEGORIES = Object.freeze([
  COLLECTIBLE_TYPES.ENERGY_CELL,
  COLLECTIBLE_TYPES.SPECTRAL_COMPASS,
  COLLECTIBLE_TYPES.PHANTOM_VEIL,
  COLLECTIBLE_TYPES.WARDING_CHARM,
  COLLECTIBLE_TYPES.TIME_FRAGMENT,
  COLLECTIBLE_TYPES.WATCHERS_EYE,
  COLLECTIBLE_TYPES.ECHO_PULSE,
  COLLECTIBLE_TYPES.SPIRIT_LANTERN,
])

export const ALL_COLLECTIBLE_CATEGORIES = Object.freeze([
  ...PERMANENT_COLLECTIBLE_CATEGORIES,
  ...OPTIONAL_COLLECTIBLE_CATEGORIES,
])

export const OPTIONAL_COLLECTIBLE_PICK_COUNT = 4
export const ACTIVE_COLLECTIBLE_CATEGORY_COUNT = 8

export const COLLECTIBLE_CONFIG = {
  [COLLECTIBLE_TYPES.HEALTH_CAPSULE]: {
    type: COLLECTIBLE_TYPES.HEALTH_CAPSULE,
    label: 'Health Capsule',
    shortLabel: 'Health',
    category: 'vitality',
    shortcut: '',
    restorePercent: 25,
    description: 'Restores 25% of maximum player health. Cannot be collected when health is full.',
    durationMs: 0,
    stackable: false,
  },
  [COLLECTIBLE_TYPES.SOUL_SHARDS]: {
    type: COLLECTIBLE_TYPES.SOUL_SHARDS,
    label: 'Soul Shards',
    shortLabel: 'Shards',
    category: 'resonance',
    shortcut: '',
    scoreValue: 125,
    description: 'Resonance fragment pulsing with supernatural energy. Increases survival score (+125).',
    durationMs: 0,
    stackable: true,
  },
  [COLLECTIBLE_TYPES.SPECTRAL_COMPASS]: {
    type: COLLECTIBLE_TYPES.SPECTRAL_COMPASS,
    label: 'Spectral Compass',
    shortLabel: 'Compass',
    category: 'artifact',
    shortcut: '',
    description: 'Temporarily attracts nearby Soul Shards toward the player for 6 seconds.',
    durationMs: 6000,
    stackable: false,
  },
  [COLLECTIBLE_TYPES.PHANTOM_VEIL]: {
    type: COLLECTIBLE_TYPES.PHANTOM_VEIL,
    label: 'Phantom Veil',
    shortLabel: 'Veil',
    category: 'artifact',
    shortcut: 'Q',
    description: 'Store and manually activate to conceal player from enemy detection for 4 seconds.',
    durationMs: 4000,
    stackable: true,
  },
  [COLLECTIBLE_TYPES.ENERGY_CELL]: {
    type: COLLECTIBLE_TYPES.ENERGY_CELL,
    label: 'Energy Cell',
    shortLabel: 'Battery',
    category: 'power',
    shortcut: '',
    restorePercent: 30,
    description: 'Restores 30% of maximum flashlight battery. Cannot be collected when battery is full.',
    durationMs: 0,
    stackable: false,
  },
  [COLLECTIBLE_TYPES.WARDING_CHARM]: {
    type: COLLECTIBLE_TYPES.WARDING_CHARM,
    label: 'Warding Charm',
    shortLabel: 'Warden',
    category: 'relic',
    shortcut: '',
    description: 'Absorbs one enemy attack, granting one-hit protection.',
    durationMs: 0,
    stackable: true,
  },
  [COLLECTIBLE_TYPES.TIME_FRAGMENT]: {
    type: COLLECTIBLE_TYPES.TIME_FRAGMENT,
    label: 'Time Fragment',
    shortLabel: 'Time',
    category: 'relic',
    shortcut: 'T',
    description: 'Store and manually activate to slow nearby enemies within 8 tiles by 50% for 5 seconds.',
    durationMs: 5000,
    stackable: true,
  },
  [COLLECTIBLE_TYPES.WATCHERS_EYE]: {
    type: COLLECTIBLE_TYPES.WATCHERS_EYE,
    label: "Watcher's Eye",
    shortLabel: 'Eye',
    category: 'artifact',
    shortcut: 'F',
    description: 'Store and manually activate to reveal nearby enemies through walls within 10 tiles for 6 seconds.',
    durationMs: 6000,
    stackable: true,
  },
  [COLLECTIBLE_TYPES.ECHO_PULSE]: {
    type: COLLECTIBLE_TYPES.ECHO_PULSE,
    label: 'Echo Pulse',
    shortLabel: 'Pulse',
    category: 'consumable',
    shortcut: 'E',
    description: 'Store and manually activate to emit a pulse stunning nearby enemies within 6 tiles for 2 seconds.',
    durationMs: 2000,
    stackable: true,
  },
  [COLLECTIBLE_TYPES.SPIRIT_LANTERN]: {
    type: COLLECTIBLE_TYPES.SPIRIT_LANTERN,
    label: 'Spirit Lantern',
    shortLabel: 'Lantern',
    category: 'artifact',
    shortcut: '',
    description: 'Illuminates the area and reveals nearby paths within 8 tiles for 8 seconds.',
    durationMs: 8000,
    stackable: false,
  },
  [COLLECTIBLE_TYPES.ECHO_REVEAL]: {
    type: COLLECTIBLE_TYPES.ECHO_REVEAL,
    label: 'Echo Reveal',
    shortLabel: 'Echo',
    category: 'ability',
    shortcut: '',
    description: 'Reveals the BFS shortest route to the exit gate.',
    durationMs: 4500,
    stackable: true,
  },
  [COLLECTIBLE_TYPES.FLARE_AMMO]: {
    type: COLLECTIBLE_TYPES.FLARE_AMMO,
    label: 'Flare Ammo',
    shortLabel: 'Flares',
    category: 'ordnance',
    shortcut: '',
    ammoAmount: FLARE_AMMO_PICKUP_REWARD,
    description: `Restores up to +${FLARE_AMMO_PICKUP_REWARD} Flare Gun rounds. Cannot be collected when flare ammo is full.`,
    durationMs: 0,
    stackable: false,
  },
}

export const MANUAL_COLLECTIBLE_TYPES = Object.freeze([
  COLLECTIBLE_TYPES.PHANTOM_VEIL,
  COLLECTIBLE_TYPES.TIME_FRAGMENT,
  COLLECTIBLE_TYPES.WATCHERS_EYE,
  COLLECTIBLE_TYPES.ECHO_PULSE,
])

/**
 * Canonical inventory map keys persisted in `state.inventory` (and validated by
 * existing Firestore save rules). Immediate ammo resources such as `flare_ammo`
 * are tracked via `state.flareAmmo` rather than `state.inventory`.
 */
export const INVENTORY_COLLECTIBLE_TYPES = Object.freeze([
  COLLECTIBLE_TYPES.HEALTH_CAPSULE,
  COLLECTIBLE_TYPES.SOUL_SHARDS,
  COLLECTIBLE_TYPES.SPECTRAL_COMPASS,
  COLLECTIBLE_TYPES.PHANTOM_VEIL,
  COLLECTIBLE_TYPES.ENERGY_CELL,
  COLLECTIBLE_TYPES.WARDING_CHARM,
  COLLECTIBLE_TYPES.TIME_FRAGMENT,
  COLLECTIBLE_TYPES.WATCHERS_EYE,
  COLLECTIBLE_TYPES.ECHO_PULSE,
  COLLECTIBLE_TYPES.SPIRIT_LANTERN,
  COLLECTIBLE_TYPES.ECHO_REVEAL,
])

// For backward compatibility / alias during migration
export const POWERUP_TYPES = {
  ECHO_REVEAL: COLLECTIBLE_TYPES.ECHO_REVEAL,
}

export const POWERUP_CONFIG = {
  [COLLECTIBLE_TYPES.ECHO_REVEAL]: COLLECTIBLE_CONFIG[COLLECTIBLE_TYPES.ECHO_REVEAL],
}

export function createInitialInventory() {
  const inv = {}
  for (let i = 0; i < INVENTORY_COLLECTIBLE_TYPES.length; i += 1) {
    inv[INVENTORY_COLLECTIBLE_TYPES[i]] = 0
  }
  return inv
}

export function createInitialActiveEffects() {
  return {
    echoRevealRemainingMs: 0,
    phantomVeilRemainingMs: 0,
    spectralCompassRemainingMs: 0,
    wardingCharmsCount: 0,
    timeFragmentRemainingMs: 0,
    watchersEyeRemainingMs: 0,
    spiritLanternRemainingMs: 0,
  }
}
