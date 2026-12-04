# THE ABYSS (Maze Escape)

**THE ABYSS** is a desktop 3D atmospheric survival-horror maze escape game built with **React 19**, **Three.js (WebGL)**, **Vite**, the **Web Audio API**, and **Firebase Authentication & Cloud Firestore**.

Trapped inside an abandoned subterranean industrial facility, you descend level by level through deterministically generated labyrinths. Every floor demands careful resource management, stealth across industrial cover points, physical interaction with environmental hazards, and evasion of autonomous patrol entities to recover the required **Resonance Keycards** and reach the emergency extraction elevator.

---

## Table of Contents

1. [Game Concept & Core Gameplay Loop](#1-game-concept--core-gameplay-loop)
2. [Current Key Features](#2-current-key-features)
3. [Progression & Level Structure](#3-progression--level-structure)
4. [Enemies & AI Threat System](#4-enemies--ai-threat-system)
5. [Collectibles, Power-Ups & Abilities](#5-collectibles-power-ups--abilities)
6. [Hiding Mechanics & Stealth System](#6-hiding-mechanics--stealth-system)
7. [Environmental Hazards & Interactive Objects](#7-environmental-hazards--interactive-objects)
8. [Lighting, Flashlight, Power Outages & Atmosphere](#8-lighting-flashlight-power-outages--atmosphere)
9. [Audio Systems & Procedural Horror Soundscape](#9-audio-systems--procedural-horror-soundscape)
10. [Controls & Keybindings](#10-controls--keybindings)
11. [Start Screen, Authentication & Guest Sessions](#11-start-screen-authentication--guest-sessions)
12. [Pause Menu & Account Management](#12-pause-menu--account-management)
13. [Cloud Save System, Manual Save/Load & Autosave](#13-cloud-save-system-manual-saveload--autosave)
14. [Settings & Persistence](#14-settings--persistence)
15. [Developer Sandbox & Diagnostic Tools](#15-developer-sandbox--diagnostic-tools)
16. [Device Compatibility & Desktop-Only Support](#16-device-compatibility--desktop-only-support)
17. [Technology Stack](#17-technology-stack)
18. [Project Architecture & Directory Structure](#18-project-architecture--directory-structure)
19. [Prerequisites & Local Development Setup](#19-prerequisites--local-development-setup)
20. [Environment Variables & Configuration](#20-environment-variables--configuration)
21. [Firebase Setup (Authentication & Cloud Firestore)](#21-firebase-setup-authentication--cloud-firestore)
22. [Available Scripts & Verification](#22-available-scripts--verification)
23. [Security & Data Privacy Notes](#23-security--data-privacy-notes)
24. [Known Limitations & Platform Constraints](#24-known-limitations--platform-constraints)

---

## 1. Game Concept & Core Gameplay Loop

Each run places the survivor inside a dark, decaying underground facility where each floor is a procedurally generated 3D maze derived from a deterministic 32-bit seed.

The core survival loop on every level consists of five stages:

1. **Arrival**: Emerge from the broken arrival elevator cab (`ElevatorExitSequence`) into the facility's opening corridor.
2. **Exploration & Navigation**: Traverse multi-path and dead-end industrial corridors using the rechargeable flashlight, overhead ceiling fixtures, and optional Wayfinder guidance while conserving stamina and battery.
3. **Evasion, Stealth & Hazard Mitigation**: Evade patrolling enemies (**Wraith**, **Phantom**, and **Revenant**) by breaking line-of-sight, managing footstep and flashlight noise/visibility, hiding inside industrial cover fixtures, clearing collapsed rubble, or neutralizing active hazards with repair tape and shutoff controls.
4. **Objective Recovery**: Locate and collect all mandatory **Resonance Keycards** scattered across the sector while gathering **Soul Shards**, **Health Capsules**, **Energy Cells**, and tactical abilities.
5. **Extraction**: Unlock the emergency extraction elevator gate once all required Resonance Keycards are secured, enter the extraction cab (`ElevatorExtractionSequence`), and descend to the next deeper level.

---

## 2. Current Key Features

- **Real-Time 3D WebGL Rendering**: First-person and third-person (`close`, `medium`, `far`) camera perspectives powered by Three.js with physically based materials, normal/roughness procedural textures, volumetric exponential fog (`FogExp2`), and dynamic shadow mapping.
- **Unbounded Deterministic Level Progression**: Seeded FNV-1a level derivation scaling from an `11×11` grid on Level 1 up to `51×51` on deep facility floors, with progressive corridor braiding, enemy density, hazard variety, and keycard requirements.
- **Three Distinct Autonomous Enemy Archetypes**: **Wraith**, **Phantom**, and **Revenant** agents with state-driven AI (patrol, investigate, chase, search), vision cones, walking vs. sprinting hearing radii, and spawn-safety exclusion zones.
- **12 Collectible & Ability Categories**: 4 permanent categories present on every standard level plus 4 randomly rotated from 8 optional passive and manually activated inventory abilities per floor.
- **8 Interactive Hiding Spot Types**: Context-sensitive concealment inside lockers, elevated platforms, pipe crawlspaces, machinery bays, wall alcoves, industrial curtains, floor hatches, and storage racks—with flashlight exposure and maximum occupancy timers.
- **10 Environmental Hazard Systems + 12 Prop Archetypes**: Dynamic physical hazards (collapsing ceilings/walls/grates/ducts, falling pipes/tanks/machinery, steam bursts, live electrical wiring) alongside interactive repair tape, shutoff valves, and grabbable/placeable debris.
- **100% Procedural Web Audio Engine**: Zero external audio asset files—all spatial 3D gameplay cues, footsteps, vocalizations, hazard alarms, Start Screen psychological horror ambience, and Pause Menu claustrophobic ambience are synthesized in real time via a shared `AudioContext`.
- **Authentication-Gated Launch & Cloud Saves**: Integrated **Firebase Authentication** (Email/Password + Anonymous Guest Mode + Guest-to-Account `linkWithCredential` upgrade) and **Cloud Firestore** (1 dedicated `autosave` slot + 5 named manual slots `slot_1`–`slot_5` per player UID).
- **Non-Production Developer Sandbox**: Built-in testing suite featuring 8 primary presets (plus 3 compatibility presets), per-item spawn quantities, spatial placement preferences, an interactive 2D **Manual Grid Editor**, live brightness override, and diagnostic overlays.

---

## 3. Progression & Level Structure

Level progression is governed by [`src/game/mechanics/levelProgression.js`](src/game/mechanics/levelProgression.js) and [`src/game/generation/mazeGenerator.js`](src/game/generation/mazeGenerator.js):

- **Unbounded Campaign Levels**: Levels scale continuously from Level 1 upward (`1..∞`) using deterministic per-level seeds derived from the run's 32-bit `baseSeed` via FNV-1a hashing (`getLevelSeed(level, baseSeed)`).
- **Grid Dimension Scaling**:
  $$\text{dim}(\text{level}) = 11 + 2 \times \lfloor (\text{level} - 1)^{0.75} \rfloor$$
  - **Level 1**: `11×11`
  - **Level 6**: `17×17`
  - **Level 12**: `23×23`
  - **Level 25**: `31×31`
  - **Level 50**: `47×47`
  - **Level 100+**: Capped at `51×51` odd grid dimensions for frame-budget and memory stability.
- **Progressive Corridor Braiding**: Level 1 begins as a pure spanning-tree maze (`braidFactor = 0.0`). As depth increases, dead-end braiding asymptotically approaches `0.34` (`halfSaturation = 18`), introducing tactical loops for flanking and escape while preserving claustrophobic dead ends.
- **Resonance Keycard Scaling**:
  - **Levels 1–4**: `2` keycards required
  - **Levels 5–9**: `2–3` keycards required
  - **Levels 10–14**: `3` keycards required
  - **Levels 15–19**: `3–4` keycards required
  - **Levels 20–24**: `4` keycards required
  - **Levels 25–49**: `4–5` keycards required
  - **Levels 50+**: `5–6` keycards required (capped at `8` and clamped to walkable cell capacity)
- **Scoring & Run Timer**: Completing a level awards a progressive base completion score (`1,500` scaled by level multiplier up to `12×`), a time efficiency bonus against the level par time, a remaining health bonus (`700` max), `+300` per **Resonance Keycard**, `+125` per **Soul Shard**, and `+100` per non-shard collectible (minus damage/hit penalties).

---

## 4. Enemies & AI Threat System

Enemy placement and AI parameters are defined in [`src/game/generation/enemyPlacement.js`](src/game/generation/enemyPlacement.js) and [`src/game/three/EnemyAgent.js`](src/game/three/EnemyAgent.js).

### Canonical Enemy Archetypes

| Enemy Type | Role | Patrol / Investigate / Chase Speed | Vision Range & FOV | Hearing Range (Sprint / Walk) | Attack Damage | Progression Availability |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Wraith** (`wraith`) | Balanced hunter with strong sightlines and relentless pursuit | `2.50` / `3.50` / `5.15` m/s | `13.5m` (`117°` cone) | `11.0m` / `4.5m` | `25` | Levels 1+ |
| **Phantom** (`phantom`) | Fast stalker with wide peripheral sight and acute hearing | `2.85` / `4.20` / `4.75` m/s | `12.5m` (`140.4°` cone) | `15.5m` / `7.8m` | `20` | Levels 1+ |
| **Revenant** (`revenant`) | Heavy bruiser with crushing melee damage and extended `2.05m` reach | `1.85` / `2.55` / `3.65` m/s | `10.5m` (`99°` cone) | `8.5m` / `3.5m` | `40` | Levels 11+ (or Sandbox) |

### Population & Level Depth Scaling

- **Enemy Count by Tier** (`ENEMY_PROGRESSION_SCHEDULE`):
  - **Levels 1–5**: `2–5` enemies (Wraith, Phantom)
  - **Levels 6–10**: `5–7` enemies (Wraith, Phantom)
  - **Levels 11–15**: `6–9` enemies (Wraith, Phantom, Revenant)
  - **Levels 16–20**: `8–11` enemies (Wraith, Phantom, Revenant)
  - **Levels 21–25**: `10–13` enemies (Wraith, Phantom, Revenant)
  - **Levels 26–50**: `12–18` enemies (Wraith, Phantom, Revenant)
  - **Levels 51+**: `16–24` enemies (hard-capped at `24` entities and `22%` walkable cell occupancy)
- **Asymptotic Stat Multipliers**: Enemy movement speed (up to `1.25×` Wraith, `1.30×` Phantom, `1.20×` Revenant), vision distance (up to `1.22×`–`1.28×`), hearing radius (up to `1.25×`–`1.32×`), detection delay (down to `0.80×`), attack cooldowns (down to `0.85×`), and search/lose-sight persistence scale smoothly with level depth (`(level - 1) / ((level - 1) + 25)`).
- **Spawn-Safety Exclusion Zone**: Enemies never spawn on the start cell, within a Manhattan distance of `< 3` from the player's spawn, inside the start elevator threshold, or along the direct opening-corridor line-of-sight.

---

## 5. Collectibles, Power-Ups & Abilities

Defined in [`src/game/mechanics/collectiblesConfig.js`](src/game/mechanics/collectiblesConfig.js), the game features **12 collectible categories**. Each standard level spawns all **4 permanent categories** plus **4 optional categories** randomly selected from the 8 optional types (`8` active categories per level).

### Permanent Collectibles (Present on Every Standard Level)

| Collectible | ID | Behavior & Effect |
| :--- | :--- | :--- |
| **Resonance Keycard** | `resonance_keycard` | Mandatory progression item required to unlock the level's extraction elevator gate. |
| **Soul Shards** | `soul_shards` | Collectible score crystals (`+125` score bonus each in run scoring). Can be pulled toward the player when **Spectral Compass** is active. |
| **Health Capsule** | `health_capsule` | Automatically consumed on pickup to restore **25%** of maximum health (`+25 HP`). Ignored if health is already full. |
| **Echo Reveal** | `echo_reveal` | Automatically activates on pickup, illuminating the BFS shortest path to the extraction gate for **4.5 seconds**. |

### Optional Automatic / Passive Collectibles (Activate on Pickup)

| Collectible | ID | Behavior & Effect |
| :--- | :--- | :--- |
| **Energy Cell** | `energy_cell` | Immediately restores **30%** of maximum flashlight battery. Ignored if battery is already full. |
| **Spectral Compass** | `spectral_compass` | Automatically attracts nearby **Soul Shards** toward the player for **6 seconds**. |
| **Warding Charm** | `warding_charm` | Grants stackable one-hit protection (`wardShieldCharges`) that absorbs the next enemy attack. |
| **Spirit Lantern** | `spirit_lantern` | Emits warm area illumination around the player and reveals nearby paths within `8` tiles for **8 seconds**. |

### Optional Stored Abilities (Inventory-Activated via Keyboard)

| Ability | ID | Default Key | Behavior & Effect |
| :--- | :--- | :--- | :--- |
| **Phantom Veil** | `phantom_veil` | **`Q`** | Cloaks the player from enemy visual and acoustic detection for **4 seconds**. |
| **Time Fragment** | `time_fragment` | **`T`** | Slows enemies within an `8`-tile radius by **50%** for **5 seconds**. |
| **Watcher's Eye** | `watchers_eye` | **`R`** | Highlights nearby enemies through walls within a `10`-tile radius for **6 seconds**. |
| **Echo Pulse** | `echo_pulse` | **`E`** | Releases a concussive shockwave that stuns enemies within a `6`-tile radius for **2 seconds**. |

---

## 6. Hiding Mechanics & Stealth System

Defined in [`src/game/mechanics/hidingConfig.js`](src/game/mechanics/hidingConfig.js), each standard level selects **4 of 8 industrial hiding spot archetypes** and places at least 2 instances of each selected type across valid wall mounts, alcoves, and dead ends.

### The 8 Hiding Spot Archetypes

| Hiding Spot Type | ID | Concealment | Max Occupancy | Structural Profile |
| :--- | :--- | :--- | :--- | :--- |
| **Metal Cupboard / Locker** | `metal_cupboard` | `1.00` (Enclosed) | `22s` | Tall ventilated steel locker with louvered door slits. |
| **Elevated Platform** | `elevated_platform` | `0.94` (Elevated) | `25s` | Overhead industrial catwalk (`+1.88m` eye height) accessed via ladder. |
| **Pipe Crawlspace** | `pipe_crawlspace` | `0.96` (Crouched) | `20s` | Low service bay (`0.62m` eye height) behind heavy curtains beneath pipe runs. |
| **Compressor Housing** | `machinery_hiding` | `0.98` (Enclosed) | `18s` | Hollowed industrial turbine bay with maintenance access hatch. |
| **Wall Alcove** | `wall_alcove` | `0.89` (Recessed) | `26s` | Deep dark structural recess (`2.15m` close-range discovery threshold). |
| **Heavy Industrial Curtains** | `heavy_industrial_curtains` | `0.90` (Semi-enclosed) | `24s` | Hanging overlapping dark vinyl strip curtains (`1.85m` discovery radius). |
| **Floor Hatch Pit** | `floor_hatch` | `1.00` (Sub-floor) | `21s` | Sunken sub-floor maintenance pit (`-1.24m` eye height) beneath a hinged grate. |
| **Storage Racks** | `storage_shelves` | `0.91` (Crouched) | `24s` | Concealed gap behind loaded industrial shelving (`1.95m` discovery radius). |

### Stealth & Exposure Rules

- **Entering & Exiting Cover**: Approach a hiding spot within interaction range (`2.35m`) and press **Left-Click** when prompted to enter cover. Press **Right-Click** at any time to exit.
- **Line-of-Sight Compromise**: Entering a hiding spot while an enemy already has direct line-of-sight compromises your concealment—the pursuing enemy remembers your entry and will investigate the hiding spot directly.
- **Flashlight Exposure**: Leaving your flashlight **ON** while hidden leaks a visible beam and builds exposure (`1.15s` grace period), revealing your location to enemies within `6.5m–9.8m`. Press **`L`** to extinguish your flashlight inside cover.
- **Overstay Penalty**: Remaining inside a hiding spot beyond its maximum duration (`18s–26s`, with a warning during the final `5s`) triggers a loud forced ejection (`12.5m` noise burst and `2.5s` spot cooldown) that alerts nearby patrols.

---

## 7. Environmental Hazards & Interactive Objects

Defined in [`src/game/generation/hazardTypes.js`](src/game/generation/hazardTypes.js), standard campaign levels progressively introduce **10 dynamic hazard categories** (starting with 5 types on Levels 1–5 and adding 1 new type every 5 levels until all 10 are active at Level 26+).

### The 10 Standard Environmental Hazards

1. **Ceiling Collapse** (`ceiling_collapse`): Unstable overhead concrete soffit that cracks and drops pickable/placeable rubble chunks (`Left-Click` to pick up rubble, `Right-Click` to place or drop).
2. **Rotten Furniture Collapse** (`rotten_furniture_collapse`): Precariously stacked decayed desks and cabinets that topple into the corridor and can be gripped (`Hold Left-Click`) and dragged aside.
3. **Falling Pipes & Fixtures** (`falling_pipes_fixtures`): Corroded overhead pipe assemblies that shear loose on approach and can be dragged clear after impact.
4. **Steam Pipe Burst** (`steam_pipe_burst`): High-pressure scalding steam jets that obscure vision and deal continuous thermal damage. Can be permanently sealed by collecting **Repair Tape** rolls (`Left-Click`) and applying tape (`Left-Click`) to the ruptured joint or operating nearby shutoff valves.
5. **Exposed Electrical Wiring** (`exposed_electrical_wiring`): Arcing high-voltage conduit drops that shock nearby players. Can be insulated with **Repair Tape** or disabled via local breaker panels (`Left-Click`).
6. **Collapsing Floor Grate** (`collapsing_floor_grate`): Rusted metal trench grating that buckles underfoot into a sub-floor hazard pit.
7. **Wall Collapse** (`wall_collapse`): Fractured concrete wall bay that violently shears inward into rubble clusters.
8. **Falling Water Tank** (`falling_water_tank`): Suspended industrial cistern that detaches and floods the corridor zone on impact.
9. **Falling Suspended Machinery** (`falling_suspended_machinery`): Hoist-mounted heavy machinery block that snaps its chains and blocks passage.
10. **Ventilation Duct Collapse** (`ventilation_duct_collapse`): Overhead galvanized air trunk that buckles and crashes across the passageway.

### Environmental Props & Safe Decoys

- **12 Environmental Prop Types**: Broken desks (`desk_broken`), broken/overturned chairs (`chair_broken`, `chair_overturned`), upright/overturned filing cabinets (`filing_cabinet`, `filing_cabinet_overturned`), storage lockers (`storage_locker`), storage shelves (`storage_shelf`), industrial barrels (`industrial_barrel`), wooden crates (`wooden_crate`), toolboxes (`toolbox`), electrical panels (`electrical_panel`), and debris piles (`debris_pile`).
- **Safe Decoy Fixtures**: Structurally intact pipes, ceiling ducts, floor grates, and conduits that share visual motifs with real traps to maintain psychological tension without triggering damage.

---

## 8. Lighting, Flashlight, Power Outages & Atmosphere

- **Tactical Flashlight (`SpotLight`)**:
  - Toggled via **`L`**. Drains battery at `4.0%/s` while active and recharges automatically at `12.0%/s` while switched off (or `+30%` instantly via **Energy Cells**).
  - Below `25%` battery, the beam flickers unstable warnings before automatically shutting off at `0%` until recharged above `5%`.
  - Pre-warmed at scene initialization (`this.spotlight.visible = true` with zeroed off-state intensity and cached shadow maps) so toggling the flashlight ON produces zero shader-recompilation or shadow-allocation frame stutter.
- **Overhead Corridor Ceiling Fixtures & Rolling Power Outages** ([`src/game/three/buildCeilingLights.js`](src/game/three/buildCeilingLights.js)):
  - Corridors are lit by industrial fluorescent fixtures distributed across working, flickering, and burned-out states, backed by a budgeted local bounce `PointLight` pool (`4` on High, `2` on Balanced) and downward shadow-casting `SpotLight` (`1` on High).
  - Facility sectors experience deterministic **rolling power outages** (`createCeilingPowerOutageState`) that plunge corridors into near-total darkness before emergency ballasts re-ignite.
- **Atmospheric Horror Director** ([`src/game/three/HorrorDirector.js`](src/game/three/HorrorDirector.js)):
  - Coordinates ambient dread pulses, distant structural groans, localized light flicker, exponential fog density, and optional **Camera Shake & Sway** according to the player's **Horror Director Intensity** setting (`Off`, `Low`, `Medium`, `High`).
- **Wayfinder Objective Compass**: When enabled in **Gameplay Settings**, pressing **`H`** activates an on-demand minimap directional hint pointing toward the nearest reachable uncollected **Resonance Keycard** (or the unlocked extraction gate once all keycards are collected).

---

## 9. Audio Systems & Procedural Horror Soundscape

All audio in **THE ABYSS** is procedurally synthesized in real time using the browser's **Web Audio API** over a single shared `AudioContext` ([`src/game/three/sharedAudioContext.js`](src/game/three/sharedAudioContext.js)).

- **Start Screen Psychological Horror Ambience** ([`src/game/three/StartScreenAmbienceController.js`](src/game/three/StartScreenAmbienceController.js)):
  - Plays exclusively on the desktop Start Screen and its sub-pages (`Load Game`, `Settings`, `How to Play`, `About`, `Developer Sandbox`).
  - Synthesizes a multi-layered dread soundscape: sub-bass industrial drones, dissonant metallic bowing, unsettling harmonic intervals, ventilation air rush, and distant structural impacts.
  - Synchronizes a smooth fade-out (`2.2s` standard / `0.25s` with Reduced Motion) during the Start Game transition and tears down completely before gameplay begins.
- **Pause Menu Claustrophobic Ambience** ([`src/game/three/PauseMenuAmbienceController.js`](src/game/three/PauseMenuAmbienceController.js)):
  - Activates immediately when gameplay is paused (`P` or `Esc`) and continues across all Pause Menu sub-views (`Save Game`, `Load Game`, `Abilities`, `Settings`, `How to Play`, `About`).
  - Stops immediately on Resume, Restart, Return to Main Menu, Game Over, Victory, or browser tab hide.
- **3D Spatial Gameplay Audio Engine** ([`src/game/three/HorrorAudioEngine.js`](src/game/three/HorrorAudioEngine.js), [`src/game/three/audioSynthesis.js`](src/game/three/audioSynthesis.js), [`src/game/three/playerVocalSystem.js`](src/game/three/playerVocalSystem.js)):
  - Synthesizes directional enemy proximity drones, chase stingers, surface-aware footsteps with corridor slapback echoes, player breathing/heartbeat exertion, hazard collapse/steam/electrical arcs, collectible chimes, and multi-phase elevator machinery.
  - Supports live volume channels (**Master Volume**, **Ambience & Drones**, **Sound Effects (SFX)**, **Music & Tension Stems**, plus **Mute All Audio**), **3D Spatial Audio**, **Acoustic Corridor Reverb**, and an optional **Audio Subtitles** accessibility overlay ([`src/components/game/AudioSubtitlesOverlay.jsx`](src/components/game/AudioSubtitlesOverlay.jsx)).

---

## 10. Controls & Keybindings

All 13 customizable keyboard actions (except fixed system keys **`C`** and **`Esc`**, modifier-only keys, `Ctrl`/`Alt`/`Meta` combos, and browser/OS reserved keys) can be rebound in **Settings → Mouse & Controls**. Secondary **Arrow Keys** also work for movement whenever they are not bound to another action.

### Keyboard Controls

| Action | Default Key | Rebindable | Description |
| :--- | :--- | :--- | :--- |
| **Move Forward** | **`W`** (or **`Up Arrow`**) | Yes (`moveForward`) | Move forward in the camera's facing direction (1st-person) or world/camera-relative axis. |
| **Move Backward** | **`S`** (or **`Down Arrow`**) | Yes (`moveBackward`) | Move backward / backpedal. |
| **Strafe Left** | **`A`** (or **`Left Arrow`**) | Yes (`moveLeft`) | Strafe left. |
| **Strafe Right** | **`D`** (or **`Right Arrow`**) | Yes (`moveRight`) | Strafe right. |
| **Sprint / Dash** | **`Shift`** (Hold) | Yes (`sprint`) | Increase movement speed (`5.5` → `9.0` m/s); drains stamina (`32/s`, regenerates at `42/s`) and increases enemy hearing detection radius. |
| **Toggle Flashlight** | **`L`** | Yes (`flashlight`) | Switch tactical spotlight ON/OFF. |
| **Wayfinder Beacon** | **`H`** | Yes (`wayfinder`) | Trigger a temporary minimap directional hint toward the nearest Resonance Keycard or unlocked extraction gate (when **Wayfinder Objective Compass** is enabled). |
| **Phantom Veil** | **`Q`** | Yes (`phantomVeil`) | Activate stored Phantom Veil ability (`4s` stealth cloak). |
| **Time Fragment** | **`T`** | Yes (`timeFragment`) | Activate stored Time Fragment ability (`5s` 50% enemy slow within 8 tiles). |
| **Watcher's Eye** | **`R`** | Yes (`watchersEye`) | Activate stored Watcher's Eye ability (`6s` enemy wall-reveal within 10 tiles). |
| **Echo Pulse** | **`E`** | Yes (`echoPulse`) | Activate stored Echo Pulse ability (`2s` enemy shockwave stun within 6 tiles). |
| **Toggle Camera Mode** | **`C`** | Fixed (Runtime + Persisted) | Switch between **First-Person** (`first-person`) and **Third-Person** (`third-person`) camera perspectives during gameplay (no Settings UI toggle). |
| **Cycle Camera Distance** | **`V`** | Yes (`cycleCameraDistance`) | Cycle third-person follow distance preset (**Close** `2.4m` → **Medium** `4.2m` → **Far** `6.2m`) at runtime only (not persisted in Settings). |
| **Pause Game** | **`P`** or **`Esc`** | Yes (`pause` for `P`; `Esc` fixed) | Open or close the Pause Menu, or return from a menu sub-page. |

### Mouse Controls

| Input | Context | Action |
| :--- | :--- | :--- |
| **Mouse Move** | Active 3D Viewport (Pointer Lock) | Rotate camera yaw and pitch (`invertY` and sensitivity configurable in Settings). |
| **Left-Click** | Hiding Spot / Hazard / Debris / Canvas | Enter hiding spot, pick up repair tape, seal steam/electrical hazard, pick up concrete rubble, or engage pointer lock. |
| **Hold Left-Click** | Movable Collapsed Debris / Furniture / Pipes | Grip and drag heavy collapsed obstacles clear of the corridor. |
| **Right-Click** | Hiding Spot / Held Rubble | Exit current hiding spot (`Right-Click`) or place/drop carried concrete rubble. |

---

## 11. Start Screen, Authentication & Guest Sessions

The Start Screen ([`src/components/game/StartScreen.jsx`](src/components/game/StartScreen.jsx)) presents a clean main navigation menu (`Start Game`, `Load Game`, `Settings`, `How to Play`, `About`, plus `Developer Sandbox` when unlocked) paired with an unobtrusive top-right **Account Status Bar** ([`src/components/auth/AccountStatusBar.jsx`](src/components/auth/AccountStatusBar.jsx)).

### Authentication-Gated Game Launch

- **Authenticated Players**: Clicking **Start Game** while signed into an Email/Password account or an active Firebase Guest session launches the game immediately without interruption.
- **Unauthenticated Players**: Clicking **Start Game** while signed out opens the **Authentication Choice Modal** ([`src/components/auth/AuthModal.jsx`](src/components/auth/AuthModal.jsx)), allowing the player to:
  1. **Sign In** with an existing Email & Password account.
  2. **Create Account** with a new Email & Password (minimum 6-character password with confirmation).
  3. **Continue as Guest** to enter immediately.
- **Seamless Launch Continuation**: Completing any of the three choices automatically resumes the pending `Start Game` transition without requiring a second click on `Start Game`.

### Firebase Guest Mode vs. Local-Only Guest Fallback

The authentication architecture ([`src/context/AuthContext.jsx`](src/context/AuthContext.jsx)) distinguishes between two guest modes:

1. **Firebase-Backed Guest Session (`signInAsGuest`)**:
   - Uses **Firebase Anonymous Authentication** (`signInAnonymously`) when Firebase environment variables are configured and reachable.
   - Assigns a real Firebase UID (`user.isAnonymous === true`), enabling full access to **Cloud Firestore autosaves** and **manual cloud save slots (`slot_1`–`slot_5`)** across browser refreshes on the same device.
   - Can be upgraded at any time to a permanent Email/Password account via **Upgrade Guest Account** (`linkWithCredential`), which preserves the existing anonymous UID and all existing cloud saves without creating a duplicate account.
2. **Local-Only Guest Fallback (`continueAsLocalGuest`)**:
   - Used automatically from the Start Game launch gate when Firebase environment variables are not configured (`!isConfigured`) or when anonymous authentication is unreachable due to a network/service outage.
   - Allows full local gameplay and `localStorage` settings persistence while clearly displaying **Offline Mode / Local Guest Session** in the UI without falsely claiming cloud saves are active.

---

## 12. Pause Menu & Account Management

Pressing **`P`** or **`Esc`** during gameplay opens the **Pause Menu** ([`src/components/game/PauseScreen.jsx`](src/components/game/PauseScreen.jsx)), which freezes simulation timers, unlocks the mouse cursor, starts the Pause Menu horror ambience, and provides access to:

- **Save Game**: Save the current campaign session to Manual Cloud Slots `1–5`.
- **Load Game**: Restore the dedicated `Autosave` slot or any occupied Manual Cloud Slot `1–5`.
- **Abilities**: Inspect collected Resonance Keycards, Soul Shards, active timed effects, and stored inventory abilities with their current keybindings.
- **Settings**: Modify **Audio**, **Mouse & Controls**, **Graphics**, and **Gameplay** settings live (sharing the exact same persistent local and cloud-synced settings state as the Start Screen).
- **How to Play** & **About / Credits**: Reference survival mechanics, threat profiles, and system documentation in-game.
- **Account Status Bar & Modal**: View current account status (`Email Account`, `Guest Session`, or `Local Guest`), **Upgrade Guest Account** (`linkWithCredential`), switch to an existing account, or **Sign Out** with confirmation.
- **Unsaved-Progress Protection**: Attempting to **Load Game**, return to **Main Menu**, or **Sign Out** while holding unsaved campaign progress triggers a 3-choice protection prompt (**Save Game**, **Continue Without Saving**, or **Cancel**).

---

## 13. Cloud Save System, Manual Save/Load & Autosave

Cloud persistence is implemented in [`src/services/cloudSaveService.js`](src/services/cloudSaveService.js) and [`src/game/engine/autosaveController.js`](src/game/engine/autosaveController.js), backed by **Cloud Firestore** under `/players/{uid}/saves/{slotId}`.

### Slot Architecture

- **1 Dedicated Autosave Slot (`autosave`)**:
  - Written automatically on level transitions and key progression milestones during standard campaign runs (`autosaveController.js`).
  - Strictly isolated from manual saves—cannot be manually overwritten or deleted from the Save Game screen.
- **5 Manual Save Slots (`slot_1` .. `slot_5`)**:
  - Support custom user labels up to `64` characters (`MAX_SLOT_NAME_LENGTH = 64`).
  - Prompt for explicit confirmation before overwriting an occupied slot, displaying the existing save's name, level, playtime, score, and timestamp.
  - Display rich slot metadata cards: **Level**, **Playtime**, **Score**, **Health %**, **Battery %**, **Keycards (`collected/total`)**, and last-saved timestamp.
- **Deterministic State Reconstruction**:
  - Every save document (`schemaVersion: 1`) stores a compact, sanitized gameplay snapshot (`baseSeed`, `seed`, `currentLevel`, grid `playerPos` and `lastDirection`, `health`/`maxHealth`, `battery`/`maxBattery`, inventory counts, active effect durations, `remainingItemIds`, `remainingKeycardIds`, score totals, `completedLevelScores`, `playtimeMs`, and run progress counters) up to a maximum serialized payload of `64 KiB` (`MAX_SAVE_DOCUMENT_BYTES = 65536`; typical documents are `~1.5–4 KiB`).
  - Save documents intentionally exclude full maze grids, live enemy states, camera angles, stamina, flashlight toggle state, and runtime WebGL/audio objects; the maze layout and entities are deterministically reconstructed from seeds on restore.
  - Developer Sandbox sessions are explicitly blocked from writing to campaign cloud save slots.

---

## 14. Settings & Persistence

User settings are defined in [`src/components/settings/settingsConfig.js`](src/components/settings/settingsConfig.js), rendered by [`src/components/settings/SettingsView.jsx`](src/components/settings/SettingsView.jsx), normalized in [`src/utils/persistence.js`](src/utils/persistence.js) (`SETTINGS_SCHEMA_VERSION = 2`), and synchronized to Cloud Firestore via [`src/services/cloudSettingsService.js`](src/services/cloudSettingsService.js) and [`src/hooks/useCloudSettingsSync.js`](src/hooks/useCloudSettingsSync.js). Both the Start Screen and Pause Menu share the exact same live settings state—every change takes effect immediately and persists automatically without a manual Save Settings button.

### Settings UI Categories & Options

The Settings UI exposes four tabs (`Audio`, `Mouse & Controls`, `Graphics`, `Gameplay`) plus a global **Restore Defaults** footer button (with an inline confirmation prompt that resets all four tabs back to defaults and triggers immediate local and cloud persistence):

#### 1. Audio
- **Volume Levels**:
  - **Master Volume**: Slider `0%–100%` (step `5%`, default `85%`; stored canonically as `0.85`).
  - **Ambience & Drones**: Slider `0%–100%` (step `5%`, default `55%`; stored as `0.55`).
  - **Sound Effects (SFX)**: Slider `0%–100%` (step `5%`, default `85%`; stored as `0.85`).
  - **Music & Tension Stems**: Slider `0%–100%` (step `5%`, default `60%`; stored as `0.60`).
- **Sensory Configuration**:
  - **Audio Subtitles**: Toggle (default `false`). Displays on-screen captions for nearby audio cues and events.
  - **Mute All Audio**: Toggle (default `false`). Silences all procedural Web Audio synthesizers (including Start Screen and Pause Menu ambience).
  - **3D Spatial Audio**: Toggle (default `true`). Enables real-time binaural listener orientation and distance attenuation.
  - **Acoustic Corridor Reverb**: Toggle (default `true`). Enables simulated vault echoes and corridor reflections.

#### 2. Mouse & Controls
**THE ABYSS** is strictly desktop-only (keyboard and mouse); legacy touch control fields are **not** exposed in the Settings UI.
- **Mouse & Pointer Look**:
  - **Mouse Sensitivity**: Slider `40%–250%` (step `10%`, default `100%`; mapped internally around `0.0022` rad/px, clamped to `0.0005–0.01`).
  - **Invert Y-Axis**: Toggle (default `false`). Inverts vertical pitch look.
- **Key Bindings (`Customizable Key Bindings`)**:
  - Rebindable across 13 actions grouped into **Movement** (`Move Forward` `W`, `Move Backward` `S`, `Move Left` `A`, `Move Right` `D`, `Sprint / Dash` `Shift`), **Actions** (`Toggle Flashlight` `L`, `Wayfinder Beacon` `H`), **Collectibles** (`Phantom Veil` `Q`, `Time Fragment` `T`, `Watcher's Eye` `R`, `Echo Pulse` `E`), and **Camera & System** (`Cycle Camera Distance` `V`, `Pause Game` `P`).
  - **Key Rebinding, Conflict & Reset Rules**: Only single standard keys may be bound (`Ctrl`/`Alt`/`Meta` shortcuts, modifier-only keys, `C`, `Esc`, and browser/OS reserved keys are rejected). Pressing a key already assigned to another action opens a conflict dialog with **Cancel** or **Swap Keys**. Customized actions show an inline **Reset** button (swapping safely if another action occupies its default key), and **Restore Default Keys** (with confirmation) resets all 13 bindings without resetting other settings tabs. Secondary **Arrow Keys** also work for movement when unassigned.
  - **Fixed System Keys**: **`C`** is permanently reserved for toggling First/Third-Person camera perspective during gameplay, and **`Esc`** is reserved for cancelling active keybind capture, backing out of sub-views, and Pause/Resume.

#### 3. Graphics
- **Display & Rendering Quality**:
  - **Render Resolution Scale**: Segmented selector (`Performance (1.0x)`, `Balanced (1.5x)`, `High (2.0x)`; default `High (2.0x)`). Adjusts internal WebGL pixel-ratio cap, dust particle density, and dynamic enemy light budget.
  - **Edge Smoothing (Antialiasing)**: Toggle (default `true`). Smooths geometric wall and floor edges.
- **Atmosphere & Illumination**:
  - **Volumetric Vault Fog**: Toggle (default `true`). Enables exponential depth fog (`FogExp2`).
  - **Floating Dust Motes**: Toggle (default `true`). Enables ambient floating particles illuminated by the flashlight cone.
  - **High-Contrast Wall Outlines**: Toggle (default `false`). Enhances wall edge contrast for visual accessibility.

#### 4. Gameplay
- **Camera & Perspective**:
  - **Third-Person Camera Mode**: Segmented selector (`Character Follow` [default] or `Free Look`). Controls how mouse look behaves while in Third-Person view (turns character with mouse vs. orbits camera independently).
  - **Vertical Field of View (FOV)**: Slider `55°–85°` (step `5°`, default `65°`). Automatically adapts on narrow and ultrawide windows.
  - **Camera Shake & Sway**: Toggle (default `true`). Controls sprint head bob and damage impact tremor.
- **Horror Experience & Scares**:
  - **Horror Director Intensity**: Segmented selector (`Off`, `Low`, `Medium` [default], `High`). Tunes the pacing and intensity of psychological atmosphere disturbances.
  - **Visual Scares & Anomalies**: Toggle (default `true`). Enables corridor flickers, chromatic aberration, and spectral anomalies.
- **Accessibility**:
  - **Reduced Motion**: Toggle (default `false`, or OS `prefers-reduced-motion: reduce` before any explicit local/cloud preference is stored; once saved in the cloud, your explicit `true`/`false` preference takes precedence over device OS media-query defaults on hydration). Suppresses rapid camera transitions, screen shakes, and violent jolts.
  - **Wayfinder Objective Compass**: Toggle (default `true`). Enables the on-demand minimap directional hint (**`H`**) toward the nearest uncollected Resonance Keycard (or the unlocked extraction gate).
- **Cloud Saves**:
  - **Cloud Autosave**: Toggle (default `true`). Automatically saves campaign progression to the dedicated `autosave` slot (`/players/{uid}/saves/autosave`) after level transitions and safe periodic intervals without overwriting manual save slots (`slot_1`–`slot_5`).

### Visible UI Options vs. Runtime Shortcuts & Internal Fields

- **Runtime-Only Camera Controls (Not in Settings UI)**:
  - **First-Person / Third-Person Toggle (`C`)**: Pressed during active gameplay to switch between `first-person` (default) and `third-person`. Although the current perspective (`gameplay.cameraMode`) is persisted in the v2 local/cloud settings schema so your preference carries across runs and devices, there is no Settings UI control for it.
  - **Third-Person Distance Presets (`V` / `Cycle Camera Distance`)**: Cycles **Close** (`2.4m`) → **Medium** (`4.2m`, default) → **Far** (`6.2m`) in `CameraRig.js` during gameplay only; this preset is a runtime session control and is not persisted in Settings.
- **Internal / Legacy Compatibility Fields (Not User-Configurable in UI)**:
  - The v2 canonical schema and `firestore.rules` retain `controls.touchControls` (`'auto'`), `controls.touchLookSensitivity` (`1.8`), and `controls.touchHaptics` (`true`) solely for internal/legacy preference schema compatibility (`the-abyss:preferences:v1` / `maze-escape:preferences:v1`). None of these fields are exposed in the desktop Settings UI, and touch-capable devices are blocked by `TouchUnsupportedScreen`.

### Local & Cloud Settings Persistence & Synchronization

- **Local Storage**: Settings are cached in `localStorage` under `the-abyss:settings:v1` (with automatic migration from legacy `maze-escape:settings:v1` and `the-abyss:preferences:v1` / `maze-escape:preferences:v1` keys), alongside sync state metadata in `the-abyss:settings-meta:v1`.
- **Automatic Cloud Sync**: For every authenticated Firebase user (Email/Password and Anonymous Guest sessions), canonical settings (`schemaVersion: 2`, max `16 KiB`) are stored in **Cloud Firestore** at `/players/{uid}/settings/preferences` with server-enforced timestamps. Every UI edit (or `Restore Defaults`) saves locally immediately and schedules a `700ms` debounced cloud write automatically.
- **Cross-Device Restoration & Account Isolation**: Signing in hydrates cloud settings non-blockingly and restores your preferences across devices (preserving explicit cloud settings such as `reducedMotion: false`, while merging any edits made while auth was loading). Signing out or switching accounts isolates cached account settings so one user's preferences never leak into another account or into guest defaults.
- **Guest Sessions & Migration**:
  - **Firebase Anonymous Guests** persist settings to their anonymous UID's `/players/{uid}/settings/preferences` document across browser refreshes and preserve them seamlessly when upgrading via **Upgrade Guest Account** (`linkWithCredential`).
  - **Local-Only / Unauthenticated Guests** save changes in `localStorage`. Genuine edits made while signed out automatically migrate to a newly signed-in account if that account does not yet have a cloud settings document; signing into an account that already has cloud settings restores that account's preferences instead.
- **Non-Blocking Offline Resilience**: If Firebase is unconfigured, offline, or temporarily unreachable, Settings remain fully functional using `localStorage`, tracking pending updates and automatically retrying when connectivity returns (`online`), on tab visibility/page hide (`visibilitychange` / `pagehide`), or upon opening the Pause Menu (up to `3` automatic retries per cycle).

### Separation from Developer Sandbox & Cloud Save Slots

- **User Settings vs. Developer Sandbox Configuration**: Player settings (`the-abyss:settings:v1` + `/players/{uid}/settings/preferences`) apply across Start Screen, Pause Menu, and campaign runs, whereas **Developer Sandbox** configurations persist locally under `the-abyss:dev-sandbox:v1` (non-production only) and are never synced to Cloud Firestore.
- **Settings Persistence vs. Cloud Save Slots & Cloud Autosave**: User Settings sync independently to `/players/{uid}/settings/preferences` and **never** create, overwrite, or trigger gameplay save slots (`/players/{uid}/saves/{slotId}`). The **Cloud Autosave** toggle in `Gameplay` governs only automatic campaign gameplay saves to `/players/{uid}/saves/autosave`—turning **Cloud Autosave** off does **not** disable automatic local or cloud synchronization of your Settings.

---

## 15. Developer Sandbox & Diagnostic Tools

The **Developer Sandbox** ([`src/components/sandbox/DeveloperSandboxView.jsx`](src/components/sandbox/DeveloperSandboxView.jsx), [`src/game/sandbox/sandboxConfig.js`](src/game/sandbox/sandboxConfig.js), [`src/game/sandbox/sandboxAccess.js`](src/game/sandbox/sandboxAccess.js)) is restricted strictly to **non-production** builds (`isProductionEnvironment()` fails closed in production) and allows isolated testing of hazards, enemies, hiding spots, collectibles, and environmental systems on a `21×21` baseline test floor (`0.12` braid factor).

### Unlocking the Developer Sandbox (Non-Production Only)

1. **Title Multi-Click Unlock**: Click the **`THE ABYSS`** heading on the Start Screen **7 times within 3.5 seconds** to open the **Developer Access Modal**, then enter the non-production developer access code configured via `VITE_DEV_ACCESS_CODE` (or the local non-production fallback when unset). Unlock state persists in `sessionStorage` (`maze_escape_dev_unlocked_v1`) for the active tab, and Sandbox presets/configs persist in `localStorage` (`the-abyss:dev-sandbox:v1` / legacy `maze-escape:dev-sandbox:v1`).
2. **Non-Production URL Parameters (`npm run dev`)**:
   - `?devtools=1` — Unlocks the **Developer Sandbox** button on the Start Screen.
   - `?devtools=1&sandbox=1` — Opens directly into the Developer Sandbox configuration view on load.

### Sandbox Capabilities

- **Testing Presets**: **8 primary presets** (*Default Sandbox*, *Chaotic Survival*, *Dense Collectibles*, *Minimal Hazards*, *Enemy Stress Test*, *Hazard Stress Test*, *Manual Placement Test*, *Single Entity Test*) plus **3 compatibility presets** (*Single Instance Test*, *Dense Test*, *Spread Test*).
- **Granular Per-Item Controls**: Toggle any of the 10 hazards, 3 enemies, 12 collectibles, 8 hiding spot types, props, or facility architectural layers individually, set explicit spawn quantities (bounded by item, category, and walkable-cell limits), and choose placement preferences (`Automatic / Balanced`, `Near Player Start`, `Far From Player Start`, `Near Corridors`, `Dead Ends`, `Central Area`, `Spread Out`, `Clustered`, `Isolated`).
- **Interactive 2D Manual Grid Editor** ([`src/components/sandbox/ManualGridEditorModal.jsx`](src/components/sandbox/ManualGridEditorModal.jsx)): Inspect the generated `21×21` maze layout, pin exact cell coordinates for entities (subject to global/category/walkable limits under `SANDBOX_GLOBAL_LIMITS`, e.g., `200` total spawnable entities), undo/redo edits, and validate placement rules before launching.
- **In-Game Sandbox Diagnostics**: Includes a live **Full Brightness Override** toggle in the HUD, real-time entity spawn/placement telemetry (`SandboxDiagnosticsModal`), one-click jump back to the Manual Grid Editor at a specific cell coordinate, and Pause Menu options for **Restart (Same Seed)**, **Restart (New Seed)**, and **Sandbox Config**.

---

## 16. Device Compatibility & Desktop-Only Support

**THE ABYSS** is strictly a **desktop browser application** requiring a **keyboard and mouse**.

- **Touch Hardware Compatibility Gate** ([`src/utils/deviceSupport.js`](src/utils/deviceSupport.js), [`src/components/gate/TouchUnsupportedScreen.jsx`](src/components/gate/TouchUnsupportedScreen.jsx)):
  - On startup—and continuously via runtime `touchstart` / `pointerdown` (`pointerType === 'touch'`) listeners—the application checks for touch hardware (`navigator.maxTouchPoints > 0`, `ontouchstart`, coarse pointer media queries, mobile/tablet user agents, and touchscreen laptops / 2-in-1 devices).
  - When touch-capable hardware is detected, the session latches into the **Touch Unsupported Gate** (`"APP COMING SOON — The Abyss is currently playable only on desktop browsers using a keyboard and mouse"`) and prevents WebGL, Web Audio, and Firebase Auth providers from mounting.
- **Mobile / Touch Gameplay**: Not currently supported.

---

## 17. Technology Stack

| Layer | Technology | Version (`package.json`) | Purpose |
| :--- | :--- | :--- | :--- |
| **UI Framework** | React & React DOM | `^19.3.1` | Component tree, HUD overlays, modals, menus, and state orchestration |
| **3D Engine** | Three.js | `^0.187.0` | WebGL rendering, PBR materials, lighting, shadow mapping, and spatial math |
| **Authentication & Cloud DB** | Firebase JS SDK | `^13.4.0` | Firebase Authentication (Email/Password + Anonymous) & Cloud Firestore saves |
| **Audio Engine** | Web Audio API | Native Browser API | 100% procedural real-time synthesis for gameplay, Start Screen, and Pause Menu |
| **Build Tool & Bundler** | Vite & `@vitejs/plugin-react` | `^8.3.6` / `^6.1.2` | ES module dev server (`port 3000`), HMR, and production asset bundling |
| **Linting & Quality** | ESLint & `@eslint/js` | `^10.14.0` / `^10.0.1` | Static analysis for React hooks, browser globals, and ES2020+ modules |

---

## 18. Project Architecture & Directory Structure

```text
the-abyss/
├── public/
│   └── favicon.svg                   # Application favicon
├── scripts/
│   └── run-tests.mjs                 # Node runner utility for src/game/three/test*.js (when suites are present)
├── src/
│   ├── assets/images/                # Start screen & pause menu background imagery
│   ├── components/
│   │   ├── auth/                     # AuthModal.jsx, AccountStatusBar.jsx
│   │   ├── common/                   # Button, Modal, StarRating, ToggleSwitch, modalEscape, modalFocus
│   │   ├── game/                     # StartScreen, MazeViewport3D, PauseScreen, CenterCrosshair, VictoryModal, etc.
│   │   ├── gate/                     # TouchUnsupportedScreen.jsx (desktop-only hardware gate)
│   │   ├── layout/                   # GameShell.jsx, ScreenHeader.jsx
│   │   ├── sandbox/                  # DeveloperSandboxView, ManualGridEditorModal, SandboxDiagnosticsModal
│   │   ├── save/                     # SaveLoadView.jsx, AutosaveStatusIndicator.jsx
│   │   └── settings/                 # SettingsView.jsx, settingsConfig.js, useSettingsViewController.js
│   ├── context/
│   │   ├── AuthContext.jsx           # Firebase Auth + local guest session state provider
│   │   ├── authErrors.js             # Authentication error formatting helpers
│   │   └── useAuth.js                # Custom hook for consuming AuthContext
│   ├── game/
│   │   ├── engine/                   # autosaveController, cloudSaveRestoration, elevatorLevelTransition, gameReducer, levelArrivalSequence, unsavedProgress
│   │   ├── generation/               # mazeGenerator, mazeConfig, pathfinder, enemyPlacement, hazardPlacement, hidingSpotPlacement, collectiblePlacement, keycardPlacement, etc.
│   │   ├── mechanics/                # levelProgression, collectiblesConfig, hidingConfig, movement, powerups, scoring, minimap, runTimer, wayfinder
│   │   ├── sandbox/                  # sandboxConfig.js, sandboxAccess.js, sandboxDiagnostics.js, sandboxSession.js
│   │   ├── three/                    # MazeSceneEngine, EnemyAgent/Manager, HazardAgent/Manager, HidingSpotAgent/Manager,
│   │   │                             # HorrorAudioEngine, HorrorDirector, StartScreenAmbienceController, PauseMenuAmbienceController,
│   │   │                             # CameraRig, threeConfig, and procedural 3D builder/controller modules
│   │   └── world/                    # gridCollision.js, propCollision.js, worldCoords.js
│   ├── hooks/                        # useCloudSettingsSync.js, useContinuousInput.js, useRunTimer.js
│   ├── services/
│   │   ├── firebase.js               # Safe Firebase App, Auth, and Firestore initialization
│   │   ├── cloudSaveService.js       # Firestore save-slot CRUD, payload sanitization, and schema validation
│   │   └── cloudSettingsService.js   # Firestore per-user preferences sync (/players/{uid}/settings/preferences)
│   ├── styles/                       # tokens.css, global.css, components.css, auth.css, maze.css,
│   │                                 # sandbox.css, saveLoad.css, settings.css, touch-block.css
│   ├── utils/
│   │   ├── deviceSupport.js          # Touch hardware detection and session lock monitor
│   │   ├── haptics.js                # Optional tactile haptics helpers
│   │   ├── persistence.js            # localStorage settings v2 & preferences persistence
│   │   └── rng.js                    # Deterministic PRNG utilities
│   ├── App.jsx                       # Top-level lifecycle, screen routing, audio ownership, and save coordinator
│   └── main.jsx                      # React DOM entry point
├── .env.example                      # Template for optional Developer Sandbox and Firebase environment variables
├── eslint.config.js                  # ESLint flat config
├── firebase.json                     # Firebase project rules mapping
├── firestore.rules                   # Hardened Cloud Firestore security rules (Spark plan compatible)
├── index.html                        # HTML entry point
├── package.json                      # Scripts and dependencies
└── vite.config.js                    # Vite dev/preview server configuration (0.0.0.0:3000)
```

---

## 19. Prerequisites & Local Development Setup

### Prerequisites

- **Node.js**: v20+ recommended (ES Modules support required).
- **npm**: Included with Node.js.
- **Desktop Web Browser**: Modern desktop browser with WebGL 2, Web Audio API, and Pointer Lock support (Chrome, Edge, Firefox, or Safari on a non-touch desktop/laptop).

### Installation & Running Locally

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **(Optional) Configure environment variables**:
   Copy `.env.example` to `.env.local` (or `.env`) and populate your Firebase project credentials if you want cloud authentication and Firestore saves enabled locally:
   ```bash
   cp .env.example .env.local
   ```
   *Note: If `.env.local` is omitted or left blank, the game still runs cleanly in **Offline / Local Guest Mode**.*

3. **Start the Vite development server** (runs on `http://localhost:3000`):
   ```bash
   npm run dev
   ```

4. **Build for production**:
   ```bash
   npm run build
   ```

5. **Preview the production build locally** (serves `dist/` on `http://localhost:3000`):
   ```bash
   npm run preview
   ```

---

## 20. Environment Variables & Configuration

All client-side environment variables are prefixed with `VITE_` and defined in [`.env.example`](.env.example). None of these values should ever contain private server-side admin keys.

| Environment Variable | Required | Default / Fallback | Description |
| :--- | :--- | :--- | :--- |
| `VITE_DEV_ACCESS_CODE` | Optional | Local non-production fallback (when unset) | Passcode used in the non-production 7-click **Developer Access Modal** on the Start Screen to unlock the Developer Sandbox. |
| `VITE_FIREBASE_API_KEY` | Required for Cloud Auth/Saves | Disabled (Offline Mode) | Firebase Web App public API key (`apiKey`). |
| `VITE_FIREBASE_AUTH_DOMAIN` | Required for Cloud Auth/Saves | Disabled (Offline Mode) | Firebase Authentication domain (`<project-id>.firebaseapp.com`). |
| `VITE_FIREBASE_PROJECT_ID` | Required for Cloud Auth/Saves | Disabled (Offline Mode) | Google Cloud / Firebase project ID (`projectId`). |
| `VITE_FIREBASE_APP_ID` | Required for Cloud Auth/Saves | Disabled (Offline Mode) | Firebase Web App identifier (`appId`). |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Optional | `undefined` | Optional Firebase Cloud Messaging sender ID (`messagingSenderId`). |

[`src/services/firebase.js`](src/services/firebase.js) validates the four required Firebase keys (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`), rejects placeholder strings (such as `your_firebase_api_key`), and sets `isConfigured = false` without throwing runtime errors when Firebase is not configured.

---

## 21. Firebase Setup (Authentication & Cloud Firestore)

**THE ABYSS** uses **only** **Firebase Authentication** and **Cloud Firestore**. It does **not** use Firebase Storage (`VITE_FIREBASE_STORAGE_BUCKET` is intentionally unused) and requires **no paid Blaze plan features**—everything runs within the **Firebase Spark (Free) Plan**.

To enable cloud accounts and saves in your own Firebase project:

1. **Create a Firebase Project** in the Firebase Console and register a **Web App**.
2. **Enable Authentication Providers**:
   - Go to **Build → Authentication → Sign-in method**.
   - Enable **Email/Password**.
   - Enable **Anonymous** (required for Firebase-backed Guest Mode and seamless Guest-to-Account upgrades).
3. **Provision Cloud Firestore**:
   - Go to **Build → Firestore Database** and create a database in production mode.
4. **Deploy Security Rules**:
   - Apply the rules in [`firestore.rules`](firestore.rules) (referenced by [`firebase.json`](firebase.json)).
   - The rules enforce strict per-user path isolation (`/players/{uid}/saves/{slotId}` and `/players/{uid}/settings/preferences` where `request.auth.uid == uid`), restrict save `slotId` to `'autosave'` and `'slot_1'..'slot_5'`, validate field types and payload bounds (`schemaVersion == 1` for saves, `schemaVersion == 2` for settings), block direct client deletion of `'autosave'` and `'preferences'`, and perform **zero** extra `get()` or `exists()` database reads.

---

## 22. Available Scripts & Verification

### `package.json` Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts the Vite development server at `http://localhost:3000`. |
| `npm run build` | Bundles the application for production into `dist/`. |
| `npm run lint` | Runs ESLint across the repository (`eslint .`). |
| `npm run preview` | Serves the production build from `dist/` at `http://localhost:3000`. |

### Automated Test Runner Script

[`scripts/run-tests.mjs`](scripts/run-tests.mjs) is included to run `src/game/three/test*.js` files when test suites are present. In the current repository state, no `test*.js` suites are located under `src/game/three/`, so primary automated checks are `npm run lint` and `npm run build`.

---

## 23. Security & Data Privacy Notes

- **No Hardcoded Secrets**: All environment configuration is read from `import.meta.env.VITE_*` variables; `.env.example` contains only non-secret placeholders.
- **Strict Tenant Isolation**: Cloud saves are stored under `/players/{uid}/saves/{slotId}` and user settings under `/players/{uid}/settings/preferences`. [`firestore.rules`](firestore.rules) denies all unauthenticated requests and all cross-account reads or writes at the database rule level.
- **Session-Keyed UI Boundary**: [`src/components/save/SaveLoadView.jsx`](src/components/save/SaveLoadView.jsx) keys its inner panel by the active `userId` and tracks request sequence counters so switching accounts or signing out immediately unmounts stale slot state and discards in-flight responses.
- **Temporary Credential Handling**: Password inputs in [`src/components/auth/AuthModal.jsx`](src/components/auth/AuthModal.jsx) exist only in ephemeral component state and are immediately cleared on modal close, mode switch, sign-in, account creation, or sign-out.

---

## 24. Known Limitations & Platform Constraints

- **Desktop Keyboard & Mouse Only**: Mobile phones, tablets, and touch-capable laptops/2-in-1 hybrids are gated by `TouchUnsupportedScreen` and cannot enter gameplay.
- **Single-Browser Scope for Anonymous Guest Sessions**: While Firebase Anonymous Guest sessions support cloud saves and cloud-synced settings under their anonymous UID, signing out of an un-upgraded guest session disconnects that anonymous UID from the browser. Players who wish to access their saves or cloud settings across different browsers or after signing out should upgrade their guest session to an Email/Password account (`Upgrade Guest Account`).
- **Offline / Unconfigured Firebase Environments**: When `VITE_FIREBASE_*` variables are not provided, cloud saves, cloud settings sync, and account sign-in are disabled, and gameplay runs in a single-session Local Guest mode (with user settings persisted in `localStorage`).
