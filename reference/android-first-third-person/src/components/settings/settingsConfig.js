// Centralized user settings categories, defaults, and control descriptions.
import {
  DEFAULT_AUDIO_VOLUMES,
  DEFAULT_KEY_BINDINGS,
  KEY_BINDING_DEFINITIONS,
  THIRD_PERSON_CAMERA_MODES,
} from '../../game/three/threeConfig.js'

export const SETTINGS_CATEGORIES = [
  {
    id: 'audio',
    label: 'Audio',
    description: 'Acoustic levels, directional 3D positioning, and sensory soundscapes',
  },
  {
    id: 'controls',
    label: 'Mouse & Controls',
    description: 'Look sensitivity, axis inversion, and keybinds',
  },
  {
    id: 'graphics',
    label: 'Graphics',
    description: 'Render quality, lighting, volumetric fog, and visual fidelity',
  },
  {
    id: 'gameplay',
    label: 'Gameplay',
    description: 'Camera perspective, horror director intensity, and accessibility',
  },
]

export const SETTINGS_SCHEMA = {
  audio: [
    {
      group: 'Volume Levels',
      items: [
        {
          id: 'masterVolume',
          type: 'slider',
          label: 'Master Volume',
          description: 'Overall sensory output across all audio channels',
          min: 0,
          max: 100,
          step: 5,
          defaultValue: Math.round(DEFAULT_AUDIO_VOLUMES.master * 100),
          unit: '%',
        },
        {
          id: 'ambienceVolume',
          type: 'slider',
          label: 'Ambience & Drones',
          description: 'Dark subterranean room tones, resonant hums, and ventilation',
          min: 0,
          max: 100,
          step: 5,
          defaultValue: Math.round(DEFAULT_AUDIO_VOLUMES.ambience * 100),
          unit: '%',
        },
        {
          id: 'effectsVolume',
          type: 'slider',
          label: 'Sound Effects (SFX)',
          description: 'Footsteps, flashlight clicks, keycard chimes, and environmental hazards',
          min: 0,
          max: 100,
          step: 5,
          defaultValue: Math.round(DEFAULT_AUDIO_VOLUMES.effects * 100),
          unit: '%',
        },
        {
          id: 'musicVolume',
          type: 'slider',
          label: 'Music & Tension Stems',
          description: 'Procedural horror drones and pursuit tension crescendos',
          min: 0,
          max: 100,
          step: 5,
          defaultValue: Math.round(DEFAULT_AUDIO_VOLUMES.music * 100),
          unit: '%',
        },
      ],
    },
    {
      group: 'Sensory Configuration',
      items: [
        {
          id: 'subtitles',
          type: 'toggle',
          label: 'Audio Subtitles',
          description:
            'Show on-screen cues for nearby sounds and important gameplay events.',
          defaultValue: false,
        },
        {
          id: 'muted',
          type: 'toggle',
          label: 'Mute All Audio',
          description: 'Silence all audio generators and synthesizers',
          defaultValue: false,
        },
        {
          id: 'spatialAudio',
          type: 'toggle',
          label: '3D Spatial Audio',
          description: 'Real-time binaural listener orientation and distance attenuation',
          defaultValue: true,
        },
        {
          id: 'footstepEchoes',
          type: 'toggle',
          label: 'Acoustic Corridor Reverb',
          description: 'Simulated vault reflections that hint at approaching threats',
          defaultValue: true,
        },
      ],
    },
  ],
  controls: [
    {
      group: 'Mouse & Pointer Look',
      items: [
        {
          id: 'mouseSensitivity',
          type: 'slider',
          label: 'Mouse Sensitivity',
          description: 'Horizontal and vertical turning speed for desktop pointer look',
          min: 40,
          max: 250,
          step: 10,
          defaultValue: 100,
          unit: '%',
        },
        {
          id: 'invertY',
          type: 'toggle',
          label: 'Invert Y-Axis',
          description: 'Invert vertical pitch look for mouse and drag-look',
          defaultValue: false,
        },
      ],
    },

    {
      group: 'Key Bindings',
      items: [
        {
          id: 'keybinds',
          type: 'keybindTable',
          label: 'Customizable Key Bindings',
          description:
            'Click any key to rebind (C is fixed to toggle First/Third-Person camera). Press Escape or Cancel while listening to abort. Arrow keys also work for movement when unassigned.',
          bindings: KEY_BINDING_DEFINITIONS.map((def) => ({
            id: def.id,
            action: def.action,
            category: def.category,
            defaultKey: DEFAULT_KEY_BINDINGS[def.id],
            customizable: true,
          })),
        },
      ],
    },
  ],
  graphics: [
    {
      group: 'Display & Rendering Quality',
      items: [
        {
          id: 'qualityPreset',
          type: 'segmented',
          label: 'Render Resolution Scale',
          description: 'Internal WebGL resolution scale and pixel density multiplier',
          options: [
            { value: 'performance', label: 'Performance (1.0x)' },
            { value: 'balanced', label: 'Balanced (1.5x)' },
            { value: 'high', label: 'High (2.0x)' },
          ],
          defaultValue: 'high',
        },
        {
          id: 'antialias',
          type: 'toggle',
          label: 'Edge Smoothing (Antialiasing)',
          description: 'Smooth jagged geometric lines on corridor walls and floors',
          defaultValue: true,
        },
      ],
    },
    {
      group: 'Atmosphere & Illumination',
      items: [
        {
          id: 'volumetricFog',
          type: 'toggle',
          label: 'Volumetric Vault Fog',
          description: 'Atmospheric depth fog with exponential distance falloff',
          defaultValue: true,
        },
        {
          id: 'particlesEnabled',
          type: 'toggle',
          label: 'Floating Dust Motes',
          description: 'Ambient airborne micro-debris illuminated by the flashlight beam',
          defaultValue: true,
        },
        {
          id: 'highContrast',
          type: 'toggle',
          label: 'High-Contrast Wall Outlines',
          description: 'Enhanced edge contrast for visual accessibility and clarity',
          defaultValue: false,
        },
      ],
    },
  ],
  gameplay: [
    {
      group: 'Camera & Perspective',
      items: [
        {
          id: 'thirdPersonCameraMode',
          type: 'segmented',
          label: 'Third-Person Camera Mode',
          description:
            'Press C during gameplay to toggle First/Third-Person view. Character Follow turns player with mouse; Free Look orbits independently',
          options: [
            {
              value: THIRD_PERSON_CAMERA_MODES.CHARACTER_FOLLOW,
              label: 'Character Follow',
            },
            {
              value: THIRD_PERSON_CAMERA_MODES.FREE_LOOK,
              label: 'Free Look',
            },
          ],
          defaultValue: THIRD_PERSON_CAMERA_MODES.CHARACTER_FOLLOW,
        },
        {
          id: 'fieldOfView',
          type: 'slider',
          label: 'Vertical Field of View (FOV)',
          description:
            'Baseline vertical viewing angle in degrees (adapts automatically for narrow and ultrawide windows)',
          min: 55,
          max: 85,
          step: 5,
          defaultValue: 65,
          unit: '°',
        },
        {
          id: 'cameraShake',
          type: 'toggle',
          label: 'Camera Shake & Sway',
          description: 'Procedural head bob while sprinting and impact tremor on damage',
          defaultValue: true,
        },
      ],
    },
    {
      group: 'Horror Experience & Scares',
      items: [
        {
          id: 'scareIntensity',
          type: 'segmented',
          label: 'Horror Director Intensity',
          description: 'Pacing and frequency of psychological atmosphere disturbances',
          options: [
            { value: 'off', label: 'Off' },
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' },
          ],
          defaultValue: 'medium',
        },
        {
          id: 'visualScares',
          type: 'toggle',
          label: 'Visual Scares & Anomalies',
          description: 'Corridor flickers, chromatic aberration, and spectral hallucinations',
          defaultValue: true,
        },
      ],
    },
    {
      group: 'Accessibility',
      items: [
        {
          id: 'reducedMotion',
          type: 'toggle',
          label: 'Reduced Motion',
          description: 'Suppress rapid camera transitions, screen shakes, and violent jolts',
          defaultValue: false,
        },
        {
          id: 'wayfinderGuide',
          type: 'toggle',
          label: 'Wayfinder Objective Compass',
          description: 'Provide on-demand breadcrumb direction towards nearest keycard',
          defaultValue: true,
        },
      ],
    },
    {
      group: 'Cloud Saves',
      items: [
        {
          id: 'autosaveEnabled',
          type: 'toggle',
          label: 'Cloud Autosave',
          description:
            'Automatically save progress to your separate cloud Autosave slot after level transitions and safe intervals. Never overwrites manual save slots.',
          defaultValue: true,
        },
      ],
    },
  ],
}

/**
 * Builds initial settings state from all registered items.
 */
export function getDefaultSettingsState() {
  const defaults = {}
  for (const categoryKey of Object.keys(SETTINGS_SCHEMA)) {
    const groups = SETTINGS_SCHEMA[categoryKey] || []
    for (const group of groups) {
      for (const item of group.items || []) {
        if ('defaultValue' in item) {
          defaults[item.id] = item.defaultValue
        }
      }
    }
  }
  defaults.keyBindings = { ...DEFAULT_KEY_BINDINGS }
  return defaults
}
