# THE ABYSS — Complete Web Game Context & Expo React Native Android Porting Blueprint

> **Document Purpose**: Complete, permanent, source-verified technical specification of the **THE ABYSS** 3D procedural survival-horror web game, extracted directly from the existing codebase so a separate development team or AI coding agent can recreate the entire game as a genuine native Android application using **Expo React Native (JavaScript & JSX exclusively)** without repeatedly consulting the original web source.
>
> **Verification Standard**: Every file path, formula, numerical constant, schema, Firestore path, security rule, UI token, and behavioral detail below was verified against actual source code in this repository. Items that depend on external runtime environments (live Firebase Console configuration, deployment account settings, or live headless browser screenshots) are explicitly marked **`UNVERIFIED`**. No web game source files were modified to create this document.

---

## Table of Contents

1. [Project Overview and Identity](#1-project-overview-and-identity)
2. [Technology Stack and Dependency Versions](#2-technology-stack-and-dependency-versions)
3. [Complete Source Architecture and Directory Structure](#3-complete-source-architecture-and-directory-structure)
4. [Application Initialization and Execution Flow](#4-application-initialization-and-execution-flow)
5. [Game Engine Architecture](#5-game-engine-architecture)
6. [Rendering Pipeline and Three.js Implementation](#6-rendering-pipeline-and-threejs-implementation)
7. [Procedural Generation Algorithms and Deterministic Generation](#7-procedural-generation-algorithms-and-deterministic-generation)
8. [Maze Dimensions, Level Progression and Difficulty](#8-maze-dimensions-level-progression-and-difficulty)
9. [Player Movement, Collision and Physics](#9-player-movement-collision-and-physics)
10. [Camera Modes and Camera Controls](#10-camera-modes-and-camera-controls)
11. [Enemy Types, AI States and Behavior](#11-enemy-types-ai-states-and-behavior)
12. [Combat, Weapons, Ammunition and Reloading](#12-combat-weapons-ammunition-and-reloading)
13. [Hiding Mechanics](#13-hiding-mechanics)
14. [Environmental Hazards](#14-environmental-hazards)
15. [Collectibles, Inventory and Item Definitions](#15-collectibles-inventory-and-item-definitions)
16. [Keycards, Locked Doors and Extraction](#16-keycards-locked-doors-and-extraction)
17. [Game Objectives and Win/Loss Conditions](#17-game-objectives-and-winloss-conditions)
18. [UI Screens, Menus and HUD](#18-ui-screens-menus-and-hud)
19. [Audio Architecture and Sound Assets](#19-audio-architecture-and-sound-assets)
20. [Visual Effects, Shaders, Lighting and Materials](#20-visual-effects-shaders-lighting-and-materials)
21. [Authentication and Guest Accounts](#21-authentication-and-guest-accounts)
22. [Cloud Storage and Firestore Data Architecture](#22-cloud-storage-and-firestore-data-architecture)
23. [Save Slots and Save Data Schemas](#23-save-slots-and-save-data-schemas)
24. [Settings and User Preferences](#24-settings-and-user-preferences)
25. [Firebase Security Rules and Access Restrictions](#25-firebase-security-rules-and-access-restrictions)
26. [Performance Optimizations](#26-performance-optimizations)
27. [Error Handling and Recovery](#27-error-handling-and-recovery)
28. [Complete Game Configuration and Constants](#28-complete-game-configuration-and-constants)
29. [Build and Deployment Procedures](#29-build-and-deployment-procedures)
30. [Known Limitations and Existing Bugs](#30-known-limitations-and-existing-bugs)
31. [Dependencies and External Services](#31-dependencies-and-external-services)
32. [Complete Feature Inventory](#32-complete-feature-inventory)
33. [Android Porting Requirements (Expo React Native — JavaScript & JSX Only)](#33-android-porting-requirements-expo-react-native--javascript--jsx-only)
34. [Android Feature Parity Checklist](#34-android-feature-parity-checklist)
35. [Important Implementation Details and Source File References](#35-important-implementation-details-and-source-file-references)

---

## 1. Project Overview and Identity

### 1.1 Identity & Branding
- **Official Game Title**: `THE ABYSS` (package name `the-abyss` in `package.json`, page title `THE ABYSS` in `index.html`, app metadata name in `metadata.json`).
- **Tagline / Atmospheric Hook**: `"You were never meant to leave."` (`src/components/game/StartScreen.jsx`).
- **Visual Design Language**: **Lumen Vault** — cold industrial subterranean concrete bunker aesthetic (`#0C121C` abyss void, `#182334` chamber slabs, `#F59E0B` industrial hazard amber, `#10B981` extraction emerald, `#38BDF8` resonance cyan, `#F43F5E` emergency danger crimson).
- **Historical Legacy Naming**: Early codebase iterations were named `Maze Escape — Lumen Vault`; legacy `localStorage` keys (`maze-escape:preferences:v1`, `maze-escape:settings:v1`, `maze-escape:dev-sandbox:v1`) are transparently migrated on load in `src/utils/persistence.js` and `src/game/sandbox/sandboxConfig.js`.
- **Genre & Core Loop**: Infinite-level 3D first-person / third-person procedural subterranean survival-horror maze escape game.
  1. The player descends into an abandoned subterranean industrial facility inside a malfunctioning **Broken Start Elevator** (`ElevatorExitSequence.js`).
  2. Each level is a deterministically seeded, odd-dimensioned labyrinth populated with **Resonance Keycards**, **Soul Shards**, **tactical collectibles**, **Flare Ammo**, **10 industrial environmental hazards**, **8 stealth hiding spot installations**, **environmental props**, and **3 hostile entity archetypes** (`Wraith`, `Phantom`, `Revenant`).
  3. The player explores with a rechargeable **Flashlight**, **Fog-of-War Minimap**, optional **Wayfinder Guide**, single-shot break-action **Flare Gun**, and **4 manually activated tactical abilities** (`Phantom Veil`, `Time Fragment`, `Watcher's Eye`, `Echo Pulse`), while avoiding or repairing/triggering hazards and hiding from patrolling hunters.
  4. Collecting all required **Resonance Keycards** unlocks the **Emergency Extraction Elevator**. Entering the extraction cabin triggers a multi-phase extraction ascent (`ElevatorExtractionSequence.js`), awards a progressive score and 0–3 star rating (`VictoryModal.jsx`), and advances seamlessly to `currentLevel + 1` (unbounded positive integer progression).
  5. Reaching `0` health triggers Game Over with immediate level restart or Main Menu return.

### 1.2 Target Platform on Web vs. Android Port
- **Current Web Build**: Desktop-only web application (`src/utils/deviceSupport.js` actively gates out touch-primary devices and displays `TouchUnsupportedScreen.jsx` with `"APP COMING SOON — THE FACILITY IS WAITING."`).
- **Target Android Port**: Native **Expo React Native** application written strictly in **JavaScript and JSX** (no TypeScript, no TSX, no Kotlin, no Java native modules, no Android Studio requirement, no WebView game wrapper), targeting full visual, audio, progression, and gameplay parity with native multi-touch controls.

---

## 2. Technology Stack and Dependency Versions

All versions verified directly from `/package.json`, `/vite.config.js`, `/eslint.config.js`, `/firebase.json`, and `/vercel.json`.

### 2.1 Runtime & Build Stack
| Layer | Technology | Version / Spec | Source |
| :--- | :--- | :--- | :--- |
| Language | JavaScript (ES Modules, `"type": "module"`) + JSX | ES2020+ (No TypeScript) | `package.json`, `eslint.config.js` |
| UI Framework | React + React DOM | `^19.3.1` | `package.json` |
| 3D Rendering | Three.js (WebGL2/WebGL1 + `RoomEnvironment`, `BufferGeometryUtils`) | `^0.187.0` | `package.json` |
| Backend / Auth / DB | Firebase Modular JS SDK (Auth + Firestore only) | `^13.4.0` | `package.json`, `src/services/firebase.js` |
| Audio Engine | Browser Web Audio API (100% procedural synthesis; zero audio asset files) | Native browser API | `src/game/three/HorrorAudioEngine.js` |
| Styling | Modular Vanilla CSS with CSS Custom Properties (no Tailwind/CSS-in-JS) | 9 stylesheets in `src/styles/` | `src/main.jsx` |
| Bundler / Dev Server | Vite + `@vitejs/plugin-react` | `vite ^8.3.6`, plugin `^6.1.2` | `package.json`, `vite.config.js` |
| Linting | ESLint Flat Config (`@eslint/js`, `react-hooks`, `react-refresh`, `globals`) | `eslint ^10.14.0` | `package.json`, `eslint.config.js` |
| Hosting / Deployment | Vercel SPA (`vercel.json`) + Firebase Firestore Rules (`firebase.json`) | Spark free tier | `vercel.json`, `firebase.json` |

### 2.2 Complete `package.json` Dependency Manifest
- **Runtime `dependencies`**:
  - `firebase`: `^13.4.0`
  - `react`: `^19.3.1`
  - `react-dom`: `^19.3.1`
  - `three`: `^0.187.0`
- **`devDependencies`**:
  - `@eslint/js`: `^10.0.1`
  - `@types/react`: `^19.3.0` (editor IntelliSense only; codebase has zero `.ts`/`.tsx` files)
  - `@types/react-dom`: `^19.3.0`
  - `@vitejs/plugin-react`: `^6.1.2`
  - `eslint`: `^10.14.0`
  - `eslint-plugin-react-hooks`: `^7.1.1`
  - `eslint-plugin-react-refresh`: `^0.5.7`
  - `globals`: `^17.13.0`
  - `vite`: `^8.3.6`
- **NPM Scripts**:
  - `dev`: `vite --host 0.0.0.0 --port 3000`
  - `build`: `vite build`
  - `lint`: `eslint .`
  - `preview`: `vite preview`

---

## 3. Complete Source Architecture and Directory Structure

The repository contains **172 files inside `/src`** (171 `.js`/`.jsx`/`.css` source files + 1 JPEG background asset), plus root configuration files and `/public/favicon.svg`.

### 3.1 Root Files
| File | Responsibility |
| :--- | :--- |
| `/index.html` | HTML entry shell, Google Fonts (`Space Grotesk`, `Inter`, `JetBrains Mono`), `#root` mount |
| `/package.json` | Dependencies and Vite/ESLint scripts |
| `/vite.config.js` | React plugin, manual chunk splitting (`vendor-three`, `vendor-firebase`, `vendor-react`), `chunkSizeWarningLimit: 800`, `es2020` build target |
| `/eslint.config.js` | Flat ESLint 10 configuration for `**/*.{js,jsx}` |
| `/firebase.json` | Points Firestore security rules to `firestore.rules` |
| `/firestore.rules` | 702-line strict schema-validating security rules for `players/{uid}/saves/{slotId}` and `players/{uid}/settings/preferences` |
| `/vercel.json` | SPA rewrite (`/(.*) -> /index.html`), immutable caching for `/assets/*`, `no-cache` for `index.html`, security headers |
| `/.env.example` | Documents the 6 required `VITE_FIREBASE_*` environment variables |
| `/metadata.json` | AI Studio metadata (`THE ABYSS`) |
| `/public/favicon.svg` | Vector app icon |
| `/README.md` | Project overview (contains known outdated specs audited in Section 30.2) |

### 3.2 Complete `/src` Directory & File Inventory (All 172 Files)

```text
src/
├── main.jsx                                  # Entry point, imports CSS tokens & mounts RootErrorBoundary -> AuthProvider -> App
├── App.jsx                                   # Root game state orchestrator, screen transitions, cloud saves, audio ambience, sandbox wiring
├── assets/
│   └── images/
│       └── start_screen_background_1795627907701.jpg  # Start screen atmospheric corridor backdrop (ONLY image asset in game)
├── components/
│   ├── auth/
│   │   ├── AccountStatusBar.jsx              # Top-right signed-in / guest badge + Sign In / Upgrade / Sign Out actions
│   │   └── AuthModal.jsx                     # Email/Password sign-in, sign-up, guest upgrade (linkWithCredential), launch gate
│   ├── common/
│   │   ├── Button.jsx                        # Tactile stone-slab button with variants (primary, secondary, ghost, danger, active)
│   │   ├── LazyChunkBoundary.jsx             # Error boundary + Suspense fallback for lazy-loaded modals/views
│   │   ├── Modal.jsx                         # Accessible dialog container with focus trap and Escape dismissal
│   │   ├── modalEscape.js                    # Shared ESC-key stack helper for nested modals
│   │   ├── modalFocus.js                     # Focus-trap and return-focus utility
│   │   ├── RootErrorBoundary.jsx             # Top-level crash recovery with pointer-lock release and chunk-failure classification
│   │   ├── StarRating.jsx                    # 0–3 animated star display for VictoryModal
│   │   └── ToggleSwitch.jsx                  # Accessible switch control for Settings & Sandbox
│   ├── game/
│   │   ├── AbilitiesContent.jsx              # Pause -> Abilities reference cards (11 collectibles + Keycards; omits flare_ammo)
│   │   ├── AboutContent.jsx                  # Game lore/credits modal content
│   │   ├── AudioSubtitlesOverlay.jsx         # Bottom-right closed-caption queue (max 6 entries, 4.5s lifetime)
│   │   ├── CenterCrosshair.jsx               # Dynamic center reticle (7 visual states + contextual aim/interact hint)
│   │   ├── centerCrosshairState.js           # Pure state selector for crosshair appearance & hint text
│   │   ├── ElevatorTransitionOverlay.jsx     # Fullscreen bi-parting steel door transition between levels (z-index 950)
│   │   ├── HowToPlayContent.jsx              # Controls & survival guide dynamically formatted from active keybindings
│   │   ├── levelHudFormat.js                 # Formatting helpers for Level HUD / timer / distance
│   │   ├── MazeViewport3D.jsx                # Hosts WebGL canvas, instantiates MazeSceneEngine, renders 6-zone gameplay HUD & overlays
│   │   ├── Minimap3D.jsx                     # 2D Canvas fog-of-war minimap with directional arrow, enemies (Watcher's Eye), wayfinder
│   │   ├── PauseScreen.jsx                   # Fullscreen Pause menu + embedded Save/Load, Abilities, Settings, How to Play, About, Sandbox
│   │   ├── StartScreen.jsx                   # Landing menu + hidden 7-click Developer Sandbox unlock gate
│   │   ├── StartTransitionOverlay.jsx        # 4-stage subterranean elevator descent splash (SURFACE -> LEVEL -3, z-index 1000)
│   │   ├── subtitleQueue.js                  # Priority-evicting subtitle queue data structure
│   │   ├── VictoryModal.jsx                  # Post-extraction level summary, star rating, 7-line score breakdown, Next/Replay/Menu
│   │   └── victoryModalState.js              # Pure formatting & badge derivation for VictoryModal
│   ├── gate/
│   │   └── TouchUnsupportedScreen.jsx        # Desktop-only gate screen shown on touch-primary web devices
│   ├── layout/
│   │   └── GameShell.jsx                     # Top-level full-viewport frame hosting active view
│   ├── sandbox/
│   │   ├── DeveloperSandboxView.jsx          # Full sandbox configurator (presets, seed, 5 entity tabs, quantities, preferences)
│   │   ├── ManualGridEditorModal.jsx         # Interactive 2D grid cell painter for exact manual entity placement
│   │   └── SandboxDiagnosticsModal.jsx       # Live placement report, shortfalls, failure codes, topology stats
│   ├── save/
│   │   ├── AutosaveStatusIndicator.jsx       # Top-right subtle Saving / Saved / Error pill indicator
│   │   └── SaveLoadView.jsx                  # 5 manual cloud slots + 1 dedicated autosave slot with rename/overwrite/delete/load
│   └── settings/
│       ├── SettingsView.jsx                  # Tabbed Settings UI (Audio, Controls, Graphics, Gameplay) + live keybind rebinding
│       ├── settingsConfig.js                 # Slider bounds, labels, tab definitions
│       └── useSettingsViewController.js      # Rebind listener, conflict resolution (swap/reject), reset confirmation state
├── context/
│   ├── AuthContext.jsx                       # Firebase Auth provider (Email/Pass, Anonymous Guest, Upgrade via linkWithCredential)
│   ├── authErrors.js                         # Maps Firebase auth error codes to user-friendly strings
│   └── useAuth.js                            # Consumer hook for AuthContext
├── game/
│   ├── engine/
│   │   ├── autosaveController.js             # Throttled/debounced event-driven autosave scheduler & signature deduper
│   │   ├── cloudSaveRestoration.js           # Deterministically reconstructs full maze + filters collected IDs + validates spawn/player pose
│   │   ├── elevatorLevelTransition.js        # Pure transition state machine for CLOSING_DOORS -> TRAVELING -> OPENING_DOORS
│   │   ├── gameReducer.js                    # Authoritative React reducer for run state, inventory, active effects, scoring, keycards, ammo
│   │   ├── levelArrivalSequence.js           # Coordinates start elevator arrival lock/unlock and HUD reveal
│   │   ├── spawnSequenceStages.js            # Stage definitions for elevator arrival & extraction lockouts
│   │   └── unsavedProgress.js                # Dirty-state tracker warning before overwriting/exiting unsaved runs
│   ├── generation/
│   │   ├── collectiblePlacement.js           # Deterministic placement for 11 collectibles + Flare Ammo with coexistence checks
│   │   ├── enemyPlacement.js                 # ENEMY_ARCHETYPES, level AI scaling, start-LOS exclusion zones, patrol routes
│   │   ├── environmentalPropPlacement.js     # 12 industrial prop types with wall/corner anchoring and clearance validation
│   │   ├── hazardPlacement.js                # Placement for all 10 hazard types + safe visual decoys
│   │   ├── hazardTypes.js                    # Canonical HAZARD_TYPES enum and WALL_COLLAPSE_CONSTANTS
│   │   ├── hidingSpotPlacement.js            # Selects 4 of 8 hiding types per level and anchors >=2 instances/type to valid walls
│   │   ├── keycardPlacement.js               # Places Resonance Keycards in reachable, well-separated corridors/dead-ends
│   │   ├── mazeConfig.js                     # CELL_TYPES, odd dimension constraints (5..51, base 13), braid bounds (0..0.35)
│   │   ├── mazeGenerator.js                  # Iterative randomized DFS + deterministic braiding + exit furthest-BFS selection
│   │   ├── pathfinder.js                     # BFS shortest path, reachable graph analysis, collision-aware A*/BFS, trapped-pocket detection
│   │   ├── placementCoexistence.js           # Shared spatial footprint & corridor-sealing checks across hazards/enemies/hiding/props
│   │   └── placementPreferences.js           # 9 tactical placement scorers (auto, near_start, far_start, corridors, dead_ends, central, spread, clustered, isolated)
│   ├── mechanics/
│   │   ├── collectiblesConfig.js             # Definitions for all 12 collectible types + resonance_keycard, inventory/active-effects factories
│   │   ├── flareGunConfig.js                 # Flare Gun ammo, scarce spawn schedule, 7-phase reload timeline, incapacitation duration tables
│   │   ├── flareProjectilePhysics.js         # Swept ballistic segment vs. maze walls/props/enemies collision solver
│   │   ├── gridBounds.js                     # Grid coordinate clamping and bounds helpers
│   │   ├── hidingConfig.js                   # Complete specs for all 8 hiding spots (concealment, timers, sound ranges, camera poses, OBBs)
│   │   ├── levelProgression.js               # Master progression orchestrator: seeds, dimensions, braiding, hazards, collectibles, enemies, hiding
│   │   ├── minimap.js                        # Fog-of-war visibility radius, tile discovery state, minimap projection helpers
│   │   ├── movement.js                       # Legacy 2D grid-stepping helper (largely superseded by 3D movement in MazeSceneEngine)
│   │   ├── powerups.js                       # Legacy WALL_PASS / COIN_MAGNET remnant (partially dead code; see Section 30.3)
│   │   ├── runTimer.js                       # Pause-safe monotonic elapsed run timer math
│   │   ├── scoring.js                        # Progressive Par Time formula, 7-component score breakdown, 0–3 star rating, HUD score sync
│   │   └── wayfinder.js                      # BFS shortest-path guide toward nearest uncollected keycard or unlocked extraction exit
│   ├── sandbox/
│   │   ├── sandboxAccess.js                  # 7-click secret trigger + passcode verification for Developer Sandbox
│   │   ├── sandboxConfig.js                  # 5-category entity catalog, caps, dependency normalization, localStorage persistence
│   │   ├── sandboxDiagnostics.js             # Aggregates placement reports across all generators into diagnostic payload
│   │   ├── sandboxSession.js                 # Builds custom sandbox maze overrides & non-saveable session descriptor
│   │   └── sandboxTopology.js                # Evaluates maze graph topology metrics for sandbox preview/diagnostics
│   ├── three/
│   │   ├── audioSynthesis.js                 # Low-level Web Audio DSP generators (filtered noise, metallic clangs, bursts, footsteps, reload foley)
│   │   ├── buildCeilingElectrical.js         # Overhead EMT conduit runs, junction boxes, hanging wire meshes
│   │   ├── buildCeilingLights.js             # Working/flickering/dead fluorescent housings + dynamic SpotLight budget + power outages
│   │   ├── buildCeilingVents.js              # Overhead galvanized ventilation trunking & intake grilles
│   │   ├── buildCollectibles.js              # Procedural 3D meshes + pulsing glow halos for all 12 collectibles + keycards
│   │   ├── buildElevatorShafts.js            # Vertical subterranean shaft geometry above start/exit using shaftDepthShader
│   │   ├── buildElevators.js                 # Broken Start Elevator cab + Emergency Extraction Elevator doors, panel, status beacon
│   │   ├── buildEnemy.js                     # Dispatches to Wraith, Phantom, or Revenant procedural articulated 3D rigs
│   │   ├── buildEnvironment.js               # Hemisphere/ambient lighting, FogExp2, subterranean backdrop, dust motes
│   │   ├── buildEnvironmentalProps.js        # Procedural 3D meshes for all 12 facility prop types
│   │   ├── buildFlareGun.js                  # Procedural break-action signal flare pistol mesh (hinged barrel, latch, shell, breech)
│   │   ├── buildHazards.js                   # Procedural 3D meshes + triggers for all 10 hazards and safe visual decoys
│   │   ├── buildHidingSpots.js               # Procedural 3D meshes for all 8 hiding spot installations
│   │   ├── buildMazeCeiling.js               # Industrial ceiling slabs with cutouts for elevator shafts
│   │   ├── buildMazeMeshes.js                # Floor/wall chunked geometry builder with procedural concrete materials & decals
│   │   ├── buildPlayer.js                    # Third-person articulated explorer character rig + flashlight attachment
│   │   ├── buildStructuralDeterioration.js   # Wall cracks, concrete spalling cavities, exposed rebar geometry
│   │   ├── CameraRig.js                      # FP & TP (character-follow / free-look) camera controller, wall pull-in, FOV, shake, ADS zoom, hiding poses
│   │   ├── CeilingRubbleController.js        # Interactive rubble-clearing controller after ceiling collapse
│   │   ├── CollectibleManager.js             # Animates pickups, Spectral Compass attraction, swept pickup detection
│   │   ├── collectiblePickup.js              # Swept-capsule pickup radius & condition validation (health/battery/ammo full checks)
│   │   ├── ElectricalWiringController.js     # Interactive breaker/conduit shutoff controller for exposed electrical hazards
│   │   ├── ElevatedPlatformHidingController.js # Climb-up / drop-down animation & stealth state for Elevated Platform
│   │   ├── ElevatorExitSequence.js           # Start-of-level broken elevator arrival, spark, door pry, player step-out sequence
│   │   ├── ElevatorExtractionSequence.js     # End-of-level extraction button/entry, door close, ascent shake, victory handoff
│   │   ├── EnemyAgent.js                     # Single enemy FSM (7 states), pathfinding, LOS/hearing perception, 12 attack animations, flare incapacitation
│   │   ├── EnemyManager.js                   # Spawns/ticks all enemies, coordinates global chase/alert music state, saves/restores incapacitation timers
│   │   ├── EnvironmentalFurnitureController.js # Interactive movable/pushable environmental props (carry/drop/throw)
│   │   ├── FallingPipesController.js         # Interactive debris-clearing controller for fallen pipes
│   │   ├── FallingSuspendedMachineryController.js # Interactive recovery/clearance controller for fallen suspended machinery
│   │   ├── FallingVentilationDuctController.js # Interactive clearance controller for collapsed ventilation duct
│   │   ├── FallingWaterTankController.js     # Interactive valve/debris controller for fallen water tank & water surge
│   │   ├── FirstPersonWeaponRig.js           # Camera-attached FP arms/flare gun rig, sway, recoil, ADS, 7-phase break-action reload
│   │   ├── FloorGrateController.js           # Interactive pit-bridge/recovery controller for collapsing floor grate
│   │   ├── FloorHatchHidingController.js     # Hatch lid lift, pit descent, submerged stealth framing
│   │   ├── fullscreenController.js           # Browser Fullscreen API wrapper & state synchronization
│   │   ├── geometryOptimization.js           # BufferGeometry merging, attribute normalization, bounding sphere computation
│   │   ├── HazardAgent.js                    # Individual hazard state machine (armed -> telegraph -> active -> aftermath/repaired)
│   │   ├── HazardManager.js                  # Manages all hazard instances, player/enemy damage, trigger proximity, interactive controllers
│   │   ├── hazardProximity.js                # Shared distance/LOS proximity checks for hazard arming & warnings
│   │   ├── HeavyCurtainsHidingController.js  # Vinyl curtain parting sway & semi-enclosed stealth framing
│   │   ├── HidingSpotAgent.js                # Single hiding spot runtime state, exposure timer, flashlight leak, forced ejection
│   │   ├── HidingSpotManager.js              # Orchestrates all 8 hiding spot controllers, entry denial rules, active hiding HUD state
│   │   ├── highContrastOutlines.js           # Accessibility high-contrast edge/outline highlights for interactive objects & enemies
│   │   ├── HorrorAudioEngine.js              # Master procedural Web Audio engine (5-bus mixer, reverb, spatial panner, 2D wall occlusion, voice caps)
│   │   ├── HorrorDirector.js                 # Tension-paced procedural scares (light dips, shadow silhouettes, audio stingers)
│   │   ├── MachineryHidingController.js      # Compressor bay latch/door open/close & enclosed stealth framing
│   │   ├── MazeSceneEngine.js                # Core 3D runtime (~5,000+ lines): renderer, scene graph, movement, weapon FSM, flares, collision, render loop
│   │   ├── mazeSurfaceTextures.js            # Procedural Canvas2D textures (concrete, tile, rust, decals, graffiti) + world-space concrete shader
│   │   ├── MetalCupboardHidingController.js  # Locker door hinge animation & enclosed stealth framing
│   │   ├── PauseMenuAmbienceController.js    # Subtle low-pass facility drone during Pause screen
│   │   ├── phantomGeometry.js                # Procedural articulated Phantom 3D model
│   │   ├── PipeCrawlspaceHidingController.js # Curtain part + low-crouch crawlspace stealth animation
│   │   ├── PlayerAnimator.js                 # Third-person procedural skeletal animation (idle, walk, sprint, climb, hide, flare aim/reload)
│   │   ├── playerGeometry.js                 # Third-person explorer torso, limbs, head, backpack, hands geometry
│   │   ├── playerTextures.js                 # Procedural clothing/skin/gear canvas textures for TP character
│   │   ├── playerVocalSystem.js              # Formant-filtered procedural breathing, sprint panting, gasp, injury groan synthesis
│   │   ├── revenantGeometry.js               # Procedural articulated heavy Revenant 3D model
│   │   ├── RottenFurnitureController.js      # Interactive rubble clearance for collapsed rotten furniture
│   │   ├── shaftDepthShader.js               # Custom GLSL onBeforeCompile shader for vertical abyssal shaft fade
│   │   ├── sharedAudioContext.js             # Singleton AudioContext unlock/resume manager
│   │   ├── sharedResources.js                # Reference-counted geometry/material/texture cache to prevent GPU leaks
│   │   ├── spatialChunking.js                # Partitions maze geometry into spatially culled grid chunks (maxChunkCells = 9)
│   │   ├── StartScreenAmbienceController.js  # Procedural dark ambient wind/drone bed on Start Screen
│   │   ├── SteamRepairController.js          # Interactive shutoff valve hold-to-repair controller for steam pipe bursts
│   │   ├── StorageShelvesHidingController.js # Crouched duck behind storage rack stealth framing
│   │   ├── threeConfig.js                    # Audio defaults, FOV math, camera modes/distances, 14 keybinds, horror presets, graphics presets
│   │   ├── undergroundBackdrop.js            # Subterranean cavern sky-dome & abyss boundary geometry (radius <= 240m)
│   │   ├── viewportPointerCapture.js         # Pointer Lock API + drag-look fallback management
│   │   ├── WallAlcoveHidingController.js     # Recessed wall alcove press-in stealth framing
│   │   ├── WallCollapseController.js         # Interactive rubble clearance after wall bay collapse
│   │   └── wraithGeometry.js                 # Procedural articulated Wraith 3D model
│   └── world/
│       ├── gridCollision.js                  # Circle-vs-grid-wall sliding collision, 2D ray LOS, clearance checks
│       ├── propCollision.js                  # OBB & circle collider registry for props, hiding spots, hazard rubble, movable objects
│       └── worldCoords.js                    # Bidirectional grid (row, col) <-> 3D world (x, z) transforms (CELL_SIZE = 4.0)
├── hooks/
│   ├── useCloudSettingsSync.js               # Bidirectional debounced (700ms) localStorage <-> Firestore settings sync + offline retry queue
│   ├── useContinuousInput.js                 # Keyboard/mouse state tracking bound to user's custom 14 keybindings
│   └── useRunTimer.js                        # Animation-frame run timer synchronized with pause/transition states
├── services/
│   ├── cloudSaveService.js                   # Firestore CRUD for players/{uid}/saves/{autosave|slot_1..slot_5}, payload validation (64 KiB cap)
│   ├── cloudSettingsService.js               # Firestore CRUD for players/{uid}/settings/preferences (16 KiB cap, createdAt preservation)
│   └── firebase.js                           # Initializes Firebase App, Auth, and Firestore from VITE_FIREBASE_* env vars
├── styles/
│   ├── auth.css                              # AuthModal & AccountStatusBar styles
│   ├── components.css                        # Reusable Button, Modal, ToggleSwitch, StarRating, Start/Pause/Victory layout styles
│   ├── global.css                            # CSS reset, body typography, focus rings, scrollbar, reduced-motion overrides
│   ├── maze.css                              # Complete 2,893-line gameplay HUD, crosshair, minimap, vignettes, notices, transition overlays
│   ├── sandbox.css                           # Developer Sandbox configurator, grid editor, diagnostics styles
│   ├── saveLoad.css                          # Save/Load slot cards & autosave indicator styles
│   ├── settings.css                          # Tabbed settings panels, sliders, keybinding capture rows
│   ├── tokens.css                            # Master Lumen Vault color, typography, spacing, radius, shadow, z-index CSS variables
│   └── touch-block.css                       # TouchUnsupportedScreen styling
└── utils/
    ├── deviceSupport.js                      # Touch-primary / coarse-pointer detection gating desktop web build
    ├── haptics.js                            # navigator.vibrate wrapper for feedback pulses
    ├── persistence.js                        # Settings schema v2 sanitization, legacy v1 migration, sync metadata persistence
    └── rng.js                                # FNV-1a string/number hashing (hashSeed), Mulberry32 PRNG (createRng), Fisher-Yates shuffle
```

---

## 4. Application Initialization and Execution Flow

### 4.1 Boot Sequence (`src/main.jsx` -> `src/App.jsx`)
1. **CSS Cascade Load (`src/main.jsx`)**: Loads stylesheets in strict order: `tokens.css` -> `global.css` -> `components.css` -> `maze.css` -> `settings.css` -> `auth.css` -> `saveLoad.css` -> `sandbox.css` -> `touch-block.css`.
2. **Error Boundary & Auth Wrap**: Mounts `<StrictMode><RootErrorBoundary><AuthProvider><App /></AuthProvider></RootErrorBoundary></StrictMode>` inside `#root`.
3. **Touch Device Gate (`src/utils/deviceSupport.js`)**: Before entering gameplay, `App.jsx` evaluates `isUnsupportedTouchDevice()`. If the browser reports a coarse primary pointer (`(pointer: coarse)` / touch-only mobile viewport), it renders `TouchUnsupportedScreen` and blocks the web game entirely.
4. **Firebase Auth Hydration (`src/context/AuthContext.jsx`)**:
   - Checks `isFirebaseConfigured` (`src/services/firebase.js`). If all 6 `VITE_FIREBASE_*` keys are present, attaches `onAuthStateChanged(auth, ...)`.
   - If the user has not yet authenticated on first visit, the **Launch Auth Gate** (`AuthModal`) can prompt sign-in, account creation, or **"Play as Guest"** (which calls Firebase `signInAnonymously(auth)` to obtain a real persistent anonymous UID).
5. **Settings Hydration (`src/hooks/useCloudSettingsSync.js`)**:
   - Synchronously loads local settings via `loadAllSettings()` (`the-abyss:settings:v1`, with fallback migration from `maze-escape:settings:v1` or legacy preferences).
   - Immediately applies `data-high-contrast`, `data-reduced-motion`, audio volumes, FOV, camera mode, and keybindings.
   - Once `uid` is available, fetches `players/{uid}/settings/preferences` once (no realtime listener), merges pre-hydration edits safely without cross-UID contamination, and sets up debounced (`700ms`) cloud writes.
6. **Start Screen & Ambience**:
   - `StartScreen.jsx` renders over `start_screen_background_1795627907701.jpg`.
   - `StartScreenAmbienceController.js` unlocks the shared `AudioContext` on first user gesture and starts procedural subterranean corridor ambience.
7. **Starting a New Run**:
   - User clicks **Start Game** -> `App.jsx` triggers `StartTransitionOverlay.jsx` (4-stage subterranean elevator descent: `SURFACE LEVEL` -> `LEVEL -1` -> `LEVEL -2` -> `LEVEL -3`, `minDurationMs = 2600ms` or `320ms` in reduced motion, safety timeout `10000ms`).
   - Simultaneously dispatches `START_NEW_GAME` to `gameReducer.js`, which generates Level 1 deterministically using `createLevelMaze()` (`levelProgression.js` -> `mazeGenerator.js` -> placement pipeline).
   - Mounts `MazeViewport3D.jsx`, which creates `MazeSceneEngine`, builds chunked 3D geometry, textures, lights, enemies, hazards, hiding spots, collectibles, and elevators, and begins `ElevatorExitSequence` (Broken Start Elevator arrival).
8. **Active Gameplay Loop**:
   - `MazeSceneEngine` runs a single `requestAnimationFrame` loop (or adaptive `setTimeout` throttle on software WebGL renderers).
   - High-frequency telemetry (`stamina`, `battery`, `hidingExposure`) updates HUD DOM refs directly without triggering React re-renders; discrete state transitions (`COLLECT_ITEM`, `COLLECT_KEYCARD`, `TAKE_DAMAGE`, `FIRE_FLARE`, `ACTIVATE_ITEM`, `WIN_LEVEL`) dispatch to `gameReducer.js` via callbacks.
   - `autosaveController.js` schedules cloud autosaves to `players/{uid}/saves/autosave` on key events (level arrival, keycard pickup, flare usage, health change, periodic interval) when authenticated and not in Developer Sandbox mode.
9. **Level Completion & Seamless Progression**:
   - Player enters unlocked Emergency Extraction Elevator -> `ElevatorExtractionSequence.js` locks movement, closes doors, shakes cabin, ascends -> triggers `WIN_LEVEL` -> `VictoryModal.jsx` displays progressive score breakdown and 0–3 stars.
   - Clicking **Next Level** triggers `ElevatorTransitionOverlay.jsx` (`CLOSING_DOORS` -> `TRAVELING` -> `OPENING_DOORS`), increments `currentLevel`, derives `getLevelSeed(nextLevel, baseSeed)`, rebuilds the 3D level, carries over `cumulativeScore` and `flareAmmo` (and active run metadata), and starts the new level's arrival sequence.

---

## 5. Game Engine Architecture

The architecture strictly separates **authoritative React state** (`gameReducer.js`), **pure deterministic simulation/generation modules** (`src/game/generation/`, `src/game/mechanics/`, `src/game/world/`), and the **imperative Three.js 3D runtime** (`src/game/three/MazeSceneEngine.js`).

### 5.1 Authoritative State (`src/game/engine/gameReducer.js`)
Key state fields held in the reducer:
- **Session & Progression**: `runId`, `currentLevel` (unbounded integer `>= 1`), `baseSeed` (default `409217`), `seed` (derived 32-bit unsigned int), `levelConfig`, `maze` (full generated grid + entity placement arrays), `isSandbox`, `sandboxConfig`, `sandboxDiagnostics`.
- **Lifecycle Flags**: `status` (`'idle' | 'playing' | 'paused' | 'won' | 'lost'`), `hasWon`, `isGameOver`, `isPaused`, `arrivalStage`, `extractionStage`, `transitionState`.
- **Player Vitals & Combat**: `health` (`0..100`), `maxHealth` (`100`), `damageTaken`, `hitsTaken`, `flareAmmo` (`0..3`, starts at `3`), `flareChamberLoaded` (`boolean`, invariant: `false` whenever `flareAmmo === 0`).
- **Objectives & Collectibles**: `objectivesEnabled` (`true` in standard play), `keysCollected`, `totalKeys`, `collectedKeycardIds` (array/Set), `collectedItemIds`, `shardsCollected`, `totalShards`, `nonShardCollectiblesCollected`, `totalNonShardCollectibles`, `inventory` (11 canonical keys from `INVENTORY_COLLECTIBLE_TYPES`), `activeEffects` (7 millisecond timers/counters: `echoRevealRemainingMs`, `phantomVeilRemainingMs`, `spectralCompassRemainingMs`, `wardingCharmsCount`, `timeFragmentRemainingMs`, `watchersEyeRemainingMs`, `spiritLanternRemainingMs`).
- **Scoring & Persistence**: `cumulativeScore`, `levelBaseCumulativeScore`, `shardBonus`, `collectibleBonus`, `completedLevelScores` (history map capped at 200 entries in cloud save), `lastLevelScoreSummary`, `elapsedMs`.
- **Exploration**: `exploredCells` (fog-of-war revealed cell keys for Minimap3D & cloud save).

### 5.2 Imperative 3D Runtime (`src/game/three/MazeSceneEngine.js`)
`MazeSceneEngine` owns all mutable 60fps simulation subsystems:
- **Renderer & Scene Graph**: `WebGLRenderer`, `PerspectiveCamera`, `Scene`, `PMREMGenerator` + `RoomEnvironment`, spatial chunks, overhead lights, sky dome.
- **Player Simulation**: Continuous 3D position `(x, y, z)`, vertical velocity `vy`, grounded flag, sprint stamina (`0..100`), flashlight battery (`0..100`) & toggle state, damage immunity timer (`1.2s`), carry/interaction raycast targets.
- **Weapon & Ballistics**: Active weapon slot (`empty_hands` | `flare_gun`), 7-state weapon FSM (`empty_hands`, `drawing`, `ready`, `aiming`, `reloading`, `holstering`, `blocked`), single-shot chamber sync, active flare projectiles (`flareProjectilePhysics.js`), up to `2` dynamic flare point lights (`MAX_ACTIVE_FLARE_LIGHTS = 2`).
- **Entity Managers**:
  - `EnemyManager` -> array of `EnemyAgent`
  - `HazardManager` -> array of `HazardAgent` + 9 interactive repair/clearance controllers
  - `HidingSpotManager` -> array of `HidingSpotAgent` + 8 hiding spot controllers
  - `CollectibleManager` -> 3D pickups + Spectral Compass magnetic pull + swept capsule pickup
  - `EnvironmentalFurnitureController` -> interactive push/carry/drop facility props
  - `ElevatorExitSequence` & `ElevatorExtractionSequence`
  - `HorrorDirector` -> ambient scare pacing
  - `HorrorAudioEngine` + `playerVocalSystem`
  - `CameraRig`, `FirstPersonWeaponRig`, `PlayerAnimator`
- **Bridge to React**: Calls throttled/event callbacks (`onVitalsDomTick`, `onHudStateChange`, `onCollectItem`, `onCollectKeycard`, `onTakeDamage`, `onFlareStateChange`, `onSubtitle`, `onExtractionComplete`, `onEnemyIncapacitationSync`) and exposes clean imperative methods (`setPaused`, `applySettings`, `activateManualItem`, `getSaveSnapshot`, `restoreRuntimeSnapshot`, `dispose`).

---

## 6. Rendering Pipeline and Three.js Implementation

### 6.1 WebGLRenderer Configuration (`MazeSceneEngine.js`)
- **Context Creation**: Attempts hardware-accelerated WebGL with `antialias: settings.graphics.antialias`, `powerPreference: 'high-performance'`. Detects software renderers (`SwiftShader`, `llvmpipe`, `Mesa OffScreen`, `Software`) via `WEBGL_debug_renderer_info` and switches to an adaptive low-overhead timer loop.
- **Color & Tone Mapping**:
  - `renderer.outputColorSpace = THREE.SRGBColorSpace`
  - `renderer.toneMapping = THREE.ACESFilmicToneMapping`
  - `renderer.toneMappingExposure = 1.26`
- **Shadows**:
  - `renderer.shadowMap.type = THREE.PCFShadowMap`
  - Shadow map resolution scales by graphics preset: High (`1024×1024`), Balanced (`512×512`), Performance (shadows disabled / minimal).
- **Pixel Ratio (`GRAPHICS_QUALITY_PRESETS` in `threeConfig.js`)**:
  - `performance`: `pixelRatioCap = 1.0`, `particleCount = 36`, `maxEnemyLights = 0`
  - `balanced`: `pixelRatioCap = 1.5`, `particleCount = 72`, `maxEnemyLights = 1`
  - `high`: `pixelRatioCap = 2.0`, `particleCount = 110`, `maxEnemyLights = 2`
- **Environment Lighting (`buildEnvironment.js`)**:
  - Generates an environment reflection cubemap once via `PMREMGenerator.fromScene(new RoomEnvironment(), 0.04)` with `scene.environmentIntensity = 0.13` (dark industrial metallic reflections without washing out shadows).
  - `FogExp2(0x0b111b, 0.0072)` (modulated by `volumetricFog` setting and sandbox test-brightness toggle).
  - Subterranean sky dome (`undergroundBackdrop.js`) capped at radius `240m` with camera far plane `400m` (safely enclosing max `51×51` maze span of `204m`, corner radius `144.2m`).

### 6.2 Procedural Geometry & Asset Pipeline
**Zero external `.glb`, `.gltf`, `.obj`, `.fbx`, `.hdr`, or texture image files are used in the 3D scene.** Every 3D mesh and surface texture is procedurally constructed in JavaScript:
- **Maze Architecture**: `buildMazeMeshes.js` + `buildMazeCeiling.js` + `spatialChunking.js` construct floor tiles, beveled industrial concrete walls (`WALL_HEIGHT = 4.0m`, `CELL_SIZE = 4.0m`), trim moldings, ceiling slabs with elevator shaft openings, and merge static geometries per spatial chunk (`geometryOptimization.js`).
- **Architectural Detail Layers**: `buildCeilingLights.js`, `buildCeilingVents.js`, `buildCeilingElectrical.js`, `buildStructuralDeterioration.js`, `buildElevatorShafts.js`, `buildElevators.js`, and surface decals/graffiti in `mazeSurfaceTextures.js`.
- **Characters & Creatures**:
  - Explorer player rig: `buildPlayer.js`, `playerGeometry.js`, `playerTextures.js`, `PlayerAnimator.js`.
  - Enemies: `buildEnemy.js`, `wraithGeometry.js`, `phantomGeometry.js`, `revenantGeometry.js`.
  - First-person arms & break-action flare gun: `buildFlareGun.js`, `FirstPersonWeaponRig.js`.
- **Props, Hazards, Hiding Spots, Collectibles**: `buildEnvironmentalProps.js`, `buildHazards.js`, `buildHidingSpots.js`, `buildCollectibles.js`.

### 6.3 Frame Loop Order (`MazeSceneEngine.js`)
1. Clamp frame delta `dt` (prevents physics tunneling after tab switch or GC pauses).
2. Advance start arrival (`ElevatorExitSequence`) or extraction (`ElevatorExtractionSequence`) if active.
3. Evaluate movement input, stamina, gravity, step-up climbing, grid wall sliding, and prop OBB/circle collision.
4. Update active hiding spot controller, exposure meter, and exit triggers (`HidingSpotManager`).
5. Update weapon FSM (`drawing`, `ready`, `aiming`, `reloading`, `holstering`, `blocked`), fire/reload cues, and advance swept flare projectiles (`flareProjectilePhysics.js`).
6. Update `CollectibleManager` (bob/spin animation, Spectral Compass shard pull, swept pickup detection).
7. Update `HazardManager` (proximity arming, telegraphs, damage boxes/circles/water surges, interactive repair controllers).
8. Update `EnemyManager` (7-state FSM, LOS/hearing perception, A*/BFS navigation, 12 attack animations, flare incapacitation timers).
9. Update `HorrorDirector` (tension scares), `buildCeilingLights` (flicker/outage), and `HorrorAudioEngine` (3D listener pose, spatial enemy voices, wall-occluded audio, player vocals).
10. Update `CameraRig` (FP/TP pose, spring-arm wall collision pull-in, ADS FOV zoom, bob/shake), `FirstPersonWeaponRig` / `PlayerAnimator`, and fog-distance chunk/entity culling (`48–68m`).
11. Render scene via `renderer.render(scene, camera)` and push lightweight HUD ref updates.

---

## 7. Procedural Generation Algorithms and Deterministic Generation

### 7.1 Deterministic PRNG & Seed Derivation (`src/utils/rng.js`, `src/game/mechanics/levelProgression.js`)
- **Hash Function (`hashSeed`)**: 32-bit **FNV-1a** (`offset = 2166136261`, `prime = 16777619`) on UTF-16 code units of `String(seed)`. Guarantees non-zero unsigned 32-bit output (`hash >>> 0 || 1`).
- **PRNG (`createRng`)**: **Mulberry32** 32-bit generator seeded from `hashSeed(seed)`:
  ```js
  t = (state += 0x6d2b79f5)
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  ```
- **Shuffling (`shuffleWithRng`)**: Deterministic Fisher-Yates shuffle consuming only the passed RNG instance.
- **Level Seed Formula (`getLevelSeed`)**:
  - Default `INITIAL_BASE_SEED = 409217`.
  - Level 1: returns `normalizeBaseSeed(baseSeed)` directly.
  - Level `N >= 2`: returns `hashSeed(\`level:${N}:base:${normBase}\`)`.
- **Isolated Subsystem PRNG Streams** (critical for determinism & save-file replayability — changing one subsystem never perturbs another):
  - Maze terrain: `seed`
  - Hazard type selection: `` `hazard-selection:level:${level}:seed:${seed}` ``
  - Hazard placement: `` `${seed}-hazards` ``
  - Hiding spot selection/placement: isolated seed streams
  - Collectible category selection: `` `collectible-selection:level:${level}:seed:${seed}` ``
  - Collectible quantity allocation: `` `collectible-allocation:level:${level}:seed:${seed}` ``
  - Flare ammo spawn plan: `` `flare-ammo-spawn-v1:level:${level}:base:${baseSeed}:seed:${seed}` ``
  - Enemy placement: `` `${seed}-enemies` ``

### 7.2 Maze Carving & Braiding (`src/game/generation/mazeGenerator.js`)
1. **Grid Initialization**: Odd `rows × cols` matrix filled with `CELL_TYPES.WALL (1)`.
2. **Start Cell**: Fixed near top-left interior `(1, 1)` (`CELL_TYPES.PATH = 0`).
3. **Iterative Randomized Depth-First Search (Recursive Backtracker)**:
   - Carves 2-cell steps in shuffled cardinal directions (`N, S, E, W`), knocking down the intermediate wall cell to create a perfect spanning tree of 1-cell-wide corridors surrounded by a sealed outer perimeter wall.
4. **Deterministic Braiding (`braidFactor` in `[0, 0.35]`)**:
   - Identifies dead-end `PATH` cells (walkable degree `=== 1`).
   - Removes a fraction (`braidFactor`) of eligible dead-end separator walls connecting two `PATH` cells (without breaching outer borders or creating 2×2 open slabs), creating tactical loops for kiting enemies while preserving dead-end tension.
5. **Exit Placement**: Runs BFS (`exploreReachableCells`) from `start` and chooses a maximally distant reachable `PATH` cell (preferring valid wall backing for the Emergency Extraction Elevator) to compute exact `parMoves` (shortest-path tile count).

### 7.3 Multi-Stage Entity Placement & Coexistence Pipeline
Entities are placed in a strict dependency order so every corridor remains navigable and no entity traps the player:
1. **Maze Grid + Start/Exit + Graph Topology Analysis** (`pathfinder.js`: `analyzeWalkableGraph` classifies every walkable tile by degree into `dead_end`, `straight`, `corner`, `t_junction`, `crossroads`).
2. **Keycards** (`keycardPlacement.js`): Placed in reachable cells separated from start, exit, and each other.
3. **Environmental Hazards & Safe Decoys** (`hazardPlacement.js`): Placed on topology-appropriate tiles (e.g., wall-backed for `wall_collapse`, overhead corridors for `ceiling_collapse`, etc.) while checking `placementCoexistence.js` so corridor-sealing hazards cannot permanently isolate keycards, start, or exit.
4. **Hiding Spots** (`hidingSpotPlacement.js`): Selects `4` of `8` types per level, guarantees `>= 2` instances per selected type, anchors each flush to a backing wall (`requiresWall: true`) with verified entry clearance (`entryLocal`).
5. **Environmental Props** (`environmentalPropPlacement.js`): Places 12 prop types along walls/corners, validating collision-aware path connectivity so props never seal corridors.
6. **Collectibles & Flare Ammo** (`collectiblePlacement.js`): Places 4 permanent + 4 selected optional collectible categories + scarce Flare Ammo pickups without overlapping hazards/keycards/hiding spots.
7. **Enemies** (`enemyPlacement.js`):
   - Computes **5-layer Start Safety Exclusion Zone** (`buildStartSafetyExclusionZones`):
     1. Start cell
     2. Adjacent cells (Manhattan `<= 1`)
     3. Immediate vicinity (Manhattan `<= 2`)
     4. Elevator doorway threshold and entire forward corridor march (+ lateral cells for steps `<= 3`)
     5. Every cell with unobstructed 2D Bresenham line-of-sight (`checkGridLineOfSight`) from `maze.start`
   - Enforces inviolable minimum path distance `>= 3` tiles from start, excludes exit, hazards, hazard danger footprints, water surge lanes, trapped pockets behind corridor-sealing hazards, and keycards.
   - Verifies navigation clearance (`isSpawnCellNavigableForArchetype`) with `findCollisionAwarePath` against prop colliders.
   - Builds a 4-waypoint deterministic sector patrol route per enemy (`buildSectorPatrolRoute`).

---

## 8. Maze Dimensions, Level Progression and Difficulty

All progression formulas are verified from `src/game/generation/mazeConfig.js` and `src/game/mechanics/levelProgression.js`.

### 8.1 Unbounded Level Progression & Maze Dimensions
- `currentLevel` is an unbounded positive integer (`1, 2, 3, ..., 5000+`).
- **Maze Dimensions Formula (`calculateMazeDimensionsForLevel`)**:
  ```text
  dim(L) = normalizeOddClamp(13 + 2 * floor((L - 1)^0.75), min = 5, max = 51)
  ```
- **Braiding Formula (`calculateBraidFactorForLevel`)**:
  ```text
  braid(L) = round4(0.34 * ((L - 1) / ((L - 1) + 18)))   // L=1 -> 0.0000; asymptotically -> 0.3400 (cap 0.35)
  ```
- **Dimension Milestones**:
  | Level | Grid Size | World Span (`× 4.0m`) | Braid Factor | Spatial Chunks (`maxChunkCells=9`) |
  | :--- | :--- | :--- | :--- | :--- |
  | Level 1 | `13 × 13` | `52m × 52m` | `0.0000` | Single unchunked (dim `<= 13`) |
  | Level 2 | `15 × 15` | `60m × 60m` | `0.0179` | `2 × 2 = 4` chunks |
  | Level 6 | `19 × 19` | `76m × 76m` | `0.0739` | `3 × 3 = 9` chunks |
  | Level 12 | `25 × 25` | `100m × 100m` | `0.1290` | `3 × 3 = 9` chunks |
  | Level 25 | `33 × 33` | `132m × 132m` | `0.1943` | `4 × 4 = 16` chunks |
  | Level 50 | `49 × 49` | `196m × 196m` | `0.2487` | `6 × 6 = 36` chunks |
  | Level 88+ | `51 × 51` (cap) | `204m × 204m` | `0.2817 -> 0.34` | `6 × 6 = 36` chunks |

### 8.2 Enemy Scaling Schedule (`ENEMY_PROGRESSION_SCHEDULE`)
Hard caps: `maxTotalEnemies = 24`, `maxWalkableOccupancyRatio = 0.22`.

| Level Range | Allowed Archetypes | Spawn Count | Notes |
| :--- | :--- | :--- | :--- |
| Levels 1–3 | `wraith` OR `phantom` | `2–3` | `single_deterministic` (`maxArchetypes: 1`) |
| Levels 4–5 | `wraith`, `phantom` | `3–4` | Both archetypes active |
| Levels 6–7 | `wraith`, `phantom` | `4` | Fixed 4 |
| Levels 8–10 | `wraith`, `phantom` | `4–5` | Mixed roster |
| Levels 11–15 | `wraith`, `phantom`, `revenant` | `6–9` | Introduces Revenant (1 if `<8`, 2 if `>=8`) |
| Levels 16–20 | `wraith`, `phantom`, `revenant` | `8–11` | Balanced heavy roster |
| Levels 21–25 | `wraith`, `phantom`, `revenant` | `10–13` | Escalated threat |
| Levels 26–50 | `wraith`, `phantom`, `revenant` | `12–18` | High density |
| Levels 51+ | `wraith`, `phantom`, `revenant` | `16–24` | Revenant ~30%, capped at 24 |

- **Per-Level AI Stat Scaling (`resolveEnemyAiConfigForLevel`)**:
  Let `progress = (level - 1) / ((level - 1) + 25)` (approaches `1.0` asymptotically):
  - Speed multiplier: `1.0` -> `1.25×` (Wraith), `1.30×` (Phantom), `1.20×` (Revenant).
  - Vision range multiplier: `1.0` -> `1.22×` (Wraith/Revenant), `1.28×` (Phantom).
  - Hearing range multiplier: `1.0` -> `1.25×` (Wraith/Revenant), `1.32×` (Phantom).
  - Detection delay multiplier: `1.0` -> `0.80×` (20% faster lock-on).
  - Attack cooldown multiplier: `1.0` -> `0.85×` (15% faster swing recovery).
  - Search duration: `+20%` max; Lose-sight duration: `+15%` max.

### 8.3 Hazard Progression Schedule (`HAZARD_TYPE_BUDGET_SCHEDULE`, `HAZARD_INSTANCE_BUDGET_SCHEDULE`)
Hard caps: `maxTotalHazards = 60`, `maxWalkableOccupancyRatio = 0.35`, `minInstancesPerType = 2`.

| Level Range | Distinct Types (of 10) | Level Range | Instances per Type |
| :--- | :--- | :--- | :--- |
| L1–3 | `2` | L1–9 | `2` |
| L4–6 | `3` | L10–19 | `3` |
| L7–10 | `4` | L20–29 | `4` |
| L11–14 | `5` | L30–39 | `5` |
| L15–18 | `6` | L40+ | `6` |
| L19–22 | `7` | | |
| L23–26 | `8` | | |
| L27–30 | `9` | | |
| L31+ | `10` (all) | | |

### 8.4 Collectible & Keycard Quantity Progression (`DEFAULT_COLLECTIBLE_QUANTITY_SETTINGS`)
- Each level always activates **4 permanent categories** (`soul_shards`, `health_capsule`, `resonance_keycard`, `echo_reveal`) + **4 randomly selected optional categories** out of 8 (`energy_cell`, `spectral_compass`, `phantom_veil`, `warding_charm`, `time_fragment`, `watchers_eye`, `echo_pulse`, `spirit_lantern`), totaling `8` active categories (plus independent scarce `flare_ammo`).
- Hard caps: `maxTotalCollectibleItems = 64`, `maxWalkableOccupancyRatio = 0.44`, `maxKeycards = 8`, `maxKeycardWalkableRatio = 0.25`.
- **Resonance Keycard Count**: L1–4: `2`, L5–9: `2–3`, L10–14: `3`, L15–19: `3–4`, L20–24: `4`, L25–49: `4–5`, L50+: `5–6`.
- **Soul Shards Count**: L1–5: `6–10`, L6–10: `8–14`, L11–20: `10–16`, L21+: `12–22`.
- **Utility / Ability Items**: Typically `1–2` in early levels scaling to `1–3` (or `2–3` for Phantom Veil L11+).

---

## 9. Player Movement, Collision and Physics

Verified from `src/game/three/MazeSceneEngine.js`, `src/game/world/worldCoords.js`, `src/game/world/gridCollision.js`, and `src/game/world/propCollision.js`.

### 9.1 World Coordinate System (`worldCoords.js`)
- `CELL_SIZE = 4.0` meters; `WALL_HEIGHT = 4.0` meters.
- Grid `(row, col)` maps to centered 3D world `(x, z)` via:
  - `x = (col - (cols - 1) / 2) * CELL_SIZE`
  - `z = (row - (rows - 1) / 2) * CELL_SIZE`
- Floor plane is `y = 0.0`; ceiling underside is `y = 4.0`.

### 9.2 Kinematics, Sprint Stamina & Vertical Physics (`MazeSceneEngine.js`)
| Parameter | Exact Value | Notes |
| :--- | :--- | :--- |
| Walk speed | `5.5 m/s` | Base horizontal movement speed |
| Sprint speed | `9.0 m/s` | Requires sprint input + moving + `!isExhausted` + `!isAiming` |
| Player collision radius | `0.75 m` | Circular horizontal footprint |
| Maximum step-up height | `0.38 m` | Allows stepping smoothly over low debris/lip platforms |
| Gravity acceleration | `24.0 m/s²` | Applied when falling off elevated platforms or floor grate pits |
| Maximum fall speed | `12.0 m/s` | Terminal downward velocity clamp |
| Stamina max | `100` | Starts full |
| Stamina sprint drain | `32 / sec` | Drains while actively sprinting |
| Stamina regen rate | `42 / sec` | Begins after `0.7s` recovery delay (`STAMINA_RECOVERY_DELAY`) |
| Exhaustion threshold | `<= 0` -> clears at `>= 35` | Prevents sprint-tapping at 1 stamina; triggers heavy panting vocals |
| Health max | `100` | Starts full; death at `<= 0` |
| Post-hit damage immunity | `1.2 s` | Prevents multi-frame burst death from overlapping hits |

### 9.3 Flashlight Physics
- **Battery Max**: `100`.
- **Drain Rate (ON)**: `4.0 / sec` (25 seconds continuous runtime from full).
- **Recharge Rate (OFF)**: `12.0 / sec` (8.33 seconds full recharge).
- **SpotLight Specs**: Intensity `11.5`, distance `48 m`, cone angle `0.31 * Math.PI` (~`55.8°`), penumbra `0.62`, decay `1.35` (flickers when battery `< 20%` or during HorrorDirector dips).
- **Stealth Penalty**: Keeping flashlight ON while hiding accelerates exposure (`flashlightExposureRate` `0.42–0.56`) and expands enemy detection range (`6.5–9.8m`).

### 9.4 Collision Resolution (`gridCollision.js`, `propCollision.js`)
- **Wall Sliding (`resolveCircleMazeCollision`)**: Checks surrounding 3×3 wall cells around `(x, z)` against player circle `radius = 0.75m`; pushes out along nearest point normal on each intersecting wall AABB so the player glides smoothly along corners and corridors without snagging.
- **Prop & Aftermath Colliders (`propCollision.js`)**: Supports three primitives:
  - Oriented Bounding Boxes (`obb`: center, `halfW`, `halfD`, `yaw`)
  - Circles (`circle`: center, `radius`)
  - Axis-aligned boxes (`aabb`)
  - Flags: `enabled`, `traversable` (for walkable debris/ramps), `enemyOnly`, `height` (supports step-up when `height <= 0.38m`).
- **Continuous Movement**: Sub-stepped when frame displacement exceeds safe fraction of radius to eliminate wall tunneling even during low-FPS frames.

---

## 10. Camera Modes and Camera Controls

Verified from `src/game/three/CameraRig.js`, `src/game/three/threeConfig.js`, and `src/game/three/viewportPointerCapture.js`.

### 10.1 Perspective Modes
1. **First-Person (`first-person`, default)**:
   - Eye height ~`1.62m` standing, smoothly interpolated down/up for hiding spots (`0.72m` crawlspace, `1.145m` machinery, `1.34m` locker, `1.88m + 0.76m` elevated platform, `-1.24m + 1.39m` floor hatch).
   - Renders `FirstPersonWeaponRig` (hands + break-action flare gun); hides third-person player body mesh.
   - Procedural walk/sprint head-bob (suppressed when `reducedMotion` is enabled).
2. **Third-Person (`third-person`, toggled with fixed key `C`)**:
   - Renders full articulated third-person explorer (`buildPlayer.js` + `PlayerAnimator.js`).
   - **Two Sub-Modes (`THIRD_PERSON_CAMERA_MODES`)**:
     - `character-follow` (default): Camera trails behind character facing direction; turning mouse rotates character heading.
     - `free-look`: Camera orbits independently around character; movement aligns to camera yaw when moving.
   - **Three Distance Presets (`cycleCameraDistance`, default key `V`)**:
     - `close`: `2.4 m`
     - `medium` (default): `4.2 m`
     - `far`: `6.2 m`
   - **Spring-Arm Wall Collision Pull-In**: Raycasts from character shoulder pivot toward desired camera position against maze walls and ceiling; pulls camera inward immediately to prevent clipping through walls, with smooth damped extension when space opens.

### 10.2 Aspect-Aware Vertical FOV (`resolveAspectAwareVerticalFov` in `threeConfig.js`)
- User slider range: `55°` to `85°` in `5°` increments (default `65°`).
- **Standard Widescreen (`1.5 <= aspect <= 1.8`)**: Uses exact configured vertical FOV.
- **Narrow / Portrait (`aspect < 1.5`)**: Smoothly expands vertical FOV (`tanHalf * (1.5 / aspect)^0.75`), capped at `min(95°, base + 28°)` to avoid tunnel vision.
- **Ultrawide (`aspect > 1.8`)**: Dampens horizontal stretching (`tanHalf * (1.8 / aspect)^0.55`) with horizontal ceiling `min(120°, refMaxH + 8°)` and vertical floor `max(45°, base * 0.72)`.
- **ADS Zoom**: Holding RMB while Flare Gun is equipped smoothly narrows FOV for aiming precision.

### 10.3 Pointer Lock, Look Sensitivity & Camera Shake
- **Desktop Pointer Capture (`viewportPointerCapture.js`)**: Clicking the canvas during gameplay requests Pointer Lock (`requestPointerLock`); if unavailable or denied, falls back seamlessly to click-and-drag look.
- **Look Sensitivity**: Default `mouseSensitivity = 0.0022` rad/px (clamped `0.0005..0.01`), optional `invertY`.
- **Pitch Limits**: Standard free pitch clamped safely inside `[-π/2 + margin, +π/2 - margin]`; per-spot `yawHalfArc`, `minPitch`, and `maxPitch` enforced while inside hiding spots (`hidingConfig.js`).
- **Camera Shake**: Trauma-driven positional/rotational shake on enemy hits, hazard collapses, flare recoil, and elevator travel; disabled cleanly when `cameraShake === false` or `reducedMotion === true`.

---

## 11. Enemy Types, AI States and Behavior

Verified from `src/game/generation/enemyPlacement.js`, `src/game/three/EnemyAgent.js`, `src/game/three/EnemyManager.js`, `src/game/three/buildEnemy.js`, `wraithGeometry.js`, `phantomGeometry.js`, and `revenantGeometry.js`.

### 11.1 Three Hostile Archetypes (Exact Level-1 Base Stats)
| Attribute | Wraith (`wraith`) | Phantom (`phantom`) | Revenant (`revenant`) |
| :--- | :--- | :--- | :--- |
| Role / Identity | Balanced relentless pursuer | Hyper-acoustic fast tracker | Heavy slow high-damage bruiser |
| First Appearance | Levels 1–3 (or Phantom) | Levels 1–3 (or Wraith) | Level 11+ |
| `patrolSpeed` | `2.50 m/s` | `2.85 m/s` | `1.85 m/s` |
| `investigateSpeed` | `3.50 m/s` | `4.20 m/s` | `2.55 m/s` |
| `chaseSpeed` | `5.15 m/s` | `4.75 m/s` | `3.65 m/s` |
| `turnSpeed` | `7.5 rad/s` | `9.0 rad/s` | `5.0 rad/s` |
| Physical `radius` | `0.55 m` | `0.50 m` | `0.64 m` |
| Flare Hitbox Height | `2.08 m` | `1.88 m` | `2.12 m` |
| `visionRange` | `13.5 m` | `12.5 m` | `10.5 m` |
| `visionFov` | `0.65π` (`117°`) | `0.78π` (`140.4°`) | `0.55π` (`99°`) |
| `closeProximityRange` | `1.65 m` | `2.00 m` | `1.50 m` |
| `hearingSprintRange` | `11.0 m` | `15.5 m` | `8.5 m` |
| `hearingWalkRange` | `4.5 m` | `7.8 m` | `3.5 m` |
| `detectionDelay` | `0.32 s` | `0.24 s` | `0.48 s` |
| `loseSightDuration` | `2.35 s` | `2.00 s` | `1.90 s` |
| `searchDuration` | `3.20 s` | `4.80 s` | `2.80 s` |
| `idleDuration` | `1.80 s` | `1.40 s` | `2.40 s` |
| `attackRange` | `1.35 m` | `1.40 m` | `2.05 m` |
| `attackDuration` | `0.80 s` | `0.68 s` | `1.05 s` |
| `attackHitDelay` | `0.38 s` | `0.32 s` | `0.58 s` |
| `attackCooldown` | `1.75 s` | `1.45 s` | `2.35 s` |
| `attackDamage` | `25 HP` | `20 HP` | `40 HP` |

### 11.2 Seven-State Finite State Machine (`EnemyAgent.js`)
1. **`idle`**: Brief pause at patrol waypoint (`idleDuration`), ambient posture sway and head scanning.
2. **`patrol`**: Follows deterministic 4-waypoint sector loop (`patrolRoute`) using collision-aware BFS/A* pathing (`findCollisionAwarePath`) with wall-sliding clearance (`getEnemyNavigationClearanceRadius`).
3. **`investigate`**: Triggered by hearing player footsteps, sprint noise, hiding-spot entry/exit/eject noise, or hazard collapse sounds. Moves at `investigateSpeed` toward the last heard acoustic coordinate.
4. **`chase`**: Triggered when visual awareness fills past `detectionDelay` (requiring distance `<= visionRange`, within `visionFov` cone or `closeProximityRange`, clear 2D ray LOS via `hasLineOfSightInMaze`, and player not concealed by `Phantom Veil` or valid stealth hiding). Sprints at `chaseSpeed`, continuously replanning path to player.
5. **`search`**: Triggered when LOS is lost for `loseSightDuration`; sweeps around the last known player position for `searchDuration` before returning to `patrol`.
6. **`attack`**: Triggered when distance `<= attackRange` and `attackCooldown <= 0`. Plays 1 of **4 procedural attack animation variations per archetype (12 total attack animations across the 3 archetypes)** and evaluates hit registration at `attackHitDelay`:
   - If the player holds a **Warding Charm** (`wardingCharmsCount > 0`), the charm is consumed to negate damage and grant brief knockback/immunity.
   - Otherwise deducts `attackDamage` from health and triggers `1.2s` damage immunity, trauma shake, red screen vignette, and vocal injury groan.
7. **`incapacitated`**: Triggered by a direct **Flare Gun** hit (or temporarily stunned for `2.0s` by **Echo Pulse**). Enemy collapses into an incapacitated pose with burnt/flickering embers, emits zero attack or chase threat, displays an on-HUD countdown timer (`WRAITH/PHANTOM/REVENANT INCAPACITATED`), and wakes back into active hunting upon timer expiry (`<ARCHETYPE> HAS AWAKENED`).

### 11.3 Special Modifiers & Active Effects Interaction
- **Time Fragment**: Slows enemies within `8` tiles (`32m`) by `50%` for `5.0s`.
- **Watcher's Eye**: Highlights enemies through walls within `10` tiles (`40m`) in 3D and renders their live dots on `Minimap3D` for `6.0s`.
- **Echo Pulse**: Stuns enemies within `6` tiles (`24m`) for `2.0s`.
- **Phantom Veil**: Conceals player from enemy visual detection for `4.0s`.

---

## 12. Combat, Weapons, Ammunition and Reloading

Verified verbatim from `src/game/mechanics/flareGunConfig.js`, `src/game/mechanics/flareProjectilePhysics.js`, `src/game/three/buildFlareGun.js`, `src/game/three/FirstPersonWeaponRig.js`, and `src/game/three/MazeSceneEngine.js`.

### 12.1 Flare Gun Specifications & Scarce Ammunition
- **Weapon Slots (`WEAPON_SLOTS`)**: `empty_hands` (Slot `1`) and `flare_gun` (Slot `2`, also cycled via mouse wheel).
- **7 Weapon States (`WEAPON_STATES`)**: `empty_hands`, `drawing` (`0.28s`), `ready`, `aiming` (RMB hold), `reloading` (`1.65s`), `holstering` (`0.22s`), `blocked` (while hiding, carrying prop, or in elevator transition).
- **Ammunition Economy**:
  - `STARTING_FLARE_AMMO = 3` (new run begins with `3` total rounds: `1` loaded in breech + `2` in reserve).
  - `MAX_FLARE_AMMO = 3` (hard carry cap; `flare_ammo` pickups cannot be collected when already at `3/3`).
  - `FLARE_AMMO_PICKUP_REWARD = 2` (restores up to `+2` rounds, clamped to `3`).
  - `FLARE_AMMO_MAX_PICKUPS_PER_LEVEL = 3`.
  - **Chamber Invariant**: Single-shot break-action breech (`chamberLoaded: boolean`). Firing empties the chamber (`chamberLoaded = false`, `flareAmmo -= 1`) and requires explicit manual reload (`R`) before firing again. `reserve = chamberLoaded && flareAmmo > 0 ? flareAmmo - 1 : flareAmmo`.
  - **Carry-Over**: Remaining `flareAmmo` and `chamberLoaded` persist across level transitions and cloud saves.
- **Scarce Level Pickup Schedule (`DEFAULT_FLARE_AMMO_SPAWN_SCHEDULE`)**:
  | Levels | Max Pickups | Probability Weights (`count: weight`) |
  | :--- | :--- | :--- |
  | L1–2 | `0` | `{ 0: 1.00 }` (rely on starting 3 rounds) |
  | L3–4 | `1` | `{ 0: 0.72, 1: 0.28 }` |
  | L5–7 | `1` | `{ 0: 0.54, 1: 0.46 }` |
  | L8–10 | `1` | `{ 0: 0.40, 1: 0.60 }` |
  | L11–15 | `2` | `{ 0: 0.34, 1: 0.44, 2: 0.22 }` |
  | L16–25 | `2` | `{ 0: 0.26, 1: 0.46, 2: 0.28 }` |
  | L26+ | `3` | `{ 0: 0.20, 1: 0.38, 2: 0.30, 3: 0.12 }` |

### 12.2 7-Phase Break-Action Reload Choreography (`evaluateFlareReloadTimeline`)
Total reload duration `FLARE_RELOAD_DURATION_SEC = 1.65s`, evaluated identically by `FirstPersonWeaponRig` (FP) and `PlayerAnimator` (TP) from normalized progress `t in [0, 1]`:

| Phase | Normalized Window `t` | Action | Audio Cue Threshold (`FLARE_RELOAD_AUDIO_EVENTS`) |
| :--- | :--- | :--- | :--- |
| 1. `reach_unlatch` | `0.00 – 0.14` | Thumb presses top break-action latch | `latch_release` at `t = 0.06` |
| 2. `break_open` | `0.14 – 0.28` | Hinged barrel snaps open (~`0.92 rad`) | `barrel_open` at `t = 0.15` |
| 3. `eject_spent` | `0.28 – 0.44` | Spent brass/red shell slides out of breech | `shell_eject` at `t = 0.29` |
| 4. `retrieve_shell` | `0.44 – 0.58` | Support hand draws fresh flare cartridge | — |
| 5. `insert_shell` | `0.58 – 0.72` | Fresh cartridge slides into breech | `shell_insert` at `t = 0.58` |
| — **Authoritative Commit** — | **`t = 0.70`** | **`FLARE_RELOAD_COMMIT_PROGRESS`**: sets `chamberLoaded = true` (canceling before `0.70` leaves breech empty; canceling after preserves loaded breech) | — |
| 6. `close_lock` | `0.72 – 0.88` | Barrel swings shut with crisp lock snap (`0.81–0.89`) | `barrel_close` at `t = 0.81` |
| 7. `return_ready` | `0.88 – 1.00` | Weapon settles back into ready stance | — |

### 12.3 Ballistics, Swept Hit Detection & Incapacitation Duration
- **Firing**: Requires `flare_gun` equipped, `chamberLoaded === true`, `flareAmmo > 0`, `fireCooldown <= 0` (`FLARE_FIRE_COOLDOWN_SEC = 0.45s`), and not blocked. Can hip-fire or ADS (RMB hold).
- **Projectile Constants**:
  - Speed: `24.0 m/s`, gravity: `2.6 m/s²`, radius: `0.08 m`, max lifetime: `1.85 s`, max distance: `32.0 m`.
  - Muzzle offset: forward `0.34m`, right `0.13m`, down `0.09m`; aim lookahead convergence: `18.0m`.
  - Dynamic lighting: Up to `MAX_ACTIVE_FLARE_LIGHTS = 2` orange-red dynamic point lights (`0xff5226` / `0xff6b35` / `0xff4d2e`) attached to active burning flares.
- **Swept Segment Collision (`flareProjectilePhysics.js`)**:
  - Tests swept segment `(prevPos -> nextPos)` against maze walls, static/prop colliders, and vertical enemy cylinders (`radius = max(0.44, baseRadius * 0.96)`, height `2.08m` Wraith / `1.88m` Phantom / `2.12m` Revenant).
- **Progression-Scaled Incapacitation Duration (`resolveEnemyIncapacitationDuration`)**:
  Linearly interpolated between milestones and clamped to archetype bounds:
  | Level | Wraith / Phantom | Revenant |
  | :--- | :--- | :--- |
  | Level 1 | `90 s` (max) | `45 s` (max) |
  | Level 5 | `75 s` | `37 s` |
  | Level 10 | `60 s` | `30 s` |
  | Level 15 | `45 s` | `22 s` |
  | Level 20 | `35 s` | `17 s` |
  | Level 30+ | `25 s` (min) | `12 s` (min) |

---

## 13. Hiding Mechanics

Verified verbatim from `src/game/mechanics/hidingConfig.js`, `src/game/generation/hidingSpotPlacement.js`, `src/game/three/HidingSpotAgent.js`, `src/game/three/HidingSpotManager.js`, and all 8 dedicated controllers.

### 13.1 Level Selection & Placement Rules
- **Total Types**: **8** industrial hiding spot installations (`ALL_HIDING_SPOT_TYPES`).
- **Per-Level Budget**: `HIDING_SPOT_SELECTION_COUNT = 4` distinct types deterministically selected per level; `MIN_HIDING_SPOT_INSTANCES_PER_TYPE = 2` (minimum `8` hiding spots per standard level).
- **Interaction**: Aim at hiding spot within `triggerRadius` (`2.25–2.45m`) and **Left-Click** to enter; **Right-Click** to exit voluntarily.

### 13.2 Complete 8-Type Hiding Spot Specification Table
| Type (`HIDING_SPOT_TYPES`) | Label | Enclosure | Concealment | Max Time | Warn Ratio | Entry / Exit / Eject Sound (m) | Noise Damp | Close Discov. Radius | Flashlight Exp. Rate / Detect Range | Eye Height / Offset Y |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `metal_cupboard` | Metal Cupboard | `enclosed` | `1.00` | `22 s` | `0.72` | `4.2 / 4.6 / 8.5` | `0.75` | `0 m` | `0.45 / 7.5 m` | `1.34 m` / `+0.08 m` |
| `elevated_platform` | Elevated Platform | `elevated` | `0.94` | `25 s` | `0.75` | `4.8 / 4.8 / 8.0` | `0.85` | `0 m` | `0.52 / 9.5 m` | `0.76 m` / `+1.88 m` |
| `pipe_crawlspace` | Pipe Crawlspace | `crouched` | `0.96` | `20 s` | `0.72` | `2.9 / 3.3 / 7.5` | `0.65` | `0 m` | `0.42 / 7.2 m` | `0.72 m` / `0 m` |
| `machinery_hiding` | Compressor Housing | `enclosed` | `0.98` | `18 s` | `0.70` | `2.8 / 3.4 / 8.8` | `0.52` | `0 m` | `0.46 / 8.0 m` | `1.145 m` / `+0.12 m` |
| `wall_alcove` | Wall Alcove | `recessed` | `0.89` | `26 s` | `0.78` | `1.8 / 2.0 / 6.2` | `0.88` | `2.15 m` | `0.56 / 9.8 m` | `1.24 m` / `0 m` |
| `heavy_industrial_curtains` | Heavy Curtains | `semi_enclosed` | `0.90` | `24 s` | `0.76` | `1.6 / 1.9 / 5.5` | `0.72` | `1.85 m` | `0.54 / 9.2 m` | `1.32 m` / `0 m` |
| `floor_hatch` | Floor Hatch Pit | `enclosed` | `1.00` | `21 s` | `0.72` | `4.5 / 4.8 / 8.6` | `0.65` | `0 m` | `0.42 / 6.5 m` | `1.39 m` (FP) / `-1.24 m` |
| `storage_shelves` | Storage Racks | `crouched` | `0.91` | `24 s` | `0.75` | `2.5 / 2.8 / 6.8` | `0.80` | `1.95 m` | `0.50 / 8.8 m` | `0.88 m` / `0 m` |

### 13.3 Stealth Rules, Entry Denial & Forced Ejection
- **Anti-Cheese Entry Denial**: If an enemy currently has direct line-of-sight to the player while chasing, attempting to enter a hiding spot displays a prioritized HUD notice (**Hiding Denied**) — the player must break LOS before ducking into cover.
- **Exposure Timer & Flashlight Leak**: Staying inside builds exposure up to `maxDurationSec`. At `warningRatio`, HUD pulses warning color and emits spot-specific audio/subtitle warning (e.g., `[Stale air inside locker]`, `[Turbine housing overheating]`). Leaving the flashlight ON multiplies exposure build-up and alerts enemies within `flashlightDetectRange`.
- **Forced Ejection**: Reaching `100%` exposure forcefully ejects the player to `entryLocal` and emits a loud acoustic alert (`ejectSoundRange`, `5.5–8.8m`) that attracts nearby hunters.
- **Open-Cover Close Discovery**: `wall_alcove` (`2.15m`), `storage_shelves` (`1.95m`), and `heavy_industrial_curtains` (`1.85m`) allow enemies walking directly past at close range to discover the player.
- **Dedicated Controllers (8 files)**: `MetalCupboardHidingController`, `ElevatedPlatformHidingController`, `PipeCrawlspaceHidingController`, `MachineryHidingController`, `WallAlcoveHidingController`, `HeavyCurtainsHidingController`, `FloorHatchHidingController`, `StorageShelvesHidingController` — each animates spot doors/curtains/hatches/climbing and locks camera yaw/pitch arcs (`yawHalfArc`, `minPitch`, `maxPitch`).

---

## 14. Environmental Hazards

Verified from `src/game/generation/hazardTypes.js`, `src/game/generation/hazardPlacement.js`, `src/game/three/HazardAgent.js`, `src/game/three/HazardManager.js`, `src/game/three/buildHazards.js`, and 9 dedicated interaction controllers.

### 14.1 All 10 Standard Environmental Hazards
| # | Hazard Type (`HAZARD_TYPES`) | Mechanism & Telegraph | Aftermath & Interactive Controller |
| :--- | :--- | :--- | :--- |
| 1 | `ceiling_collapse` | Dust/cracking soffit telegraph overhead -> concrete slab drops onto corridor | Leaves blocking rubble pile; clearable via `CeilingRubbleController.js` |
| 2 | `rotten_furniture_collapse` | Creaking unstable stacked furniture -> topples into walkway | Leaves debris obstacle; clearable via `RottenFurnitureController.js` |
| 3 | `falling_pipes_fixtures` | Overhead rattling pipes -> corroded pipe assembly drops across passage | Leaves fallen pipe obstruction; clearable via `FallingPipesController.js` |
| 4 | `steam_pipe_burst` | Hissing pressure valve -> scalding directional steam jet across corridor | Persistent hazard until shutoff valve repaired via `SteamRepairController.js` |
| 5 | `exposed_electrical_wiring` | Sparking conduit junction -> live electrical arcs across damp floor | Persistent arc zone until breaker shut off via `ElectricalWiringController.js` |
| 6 | `collapsing_floor_grate` | Metallic groan under weight -> floor maintenance grate gives way over pit | Leaves hazardous pit; recoverable/bridged via `FloorGrateController.js` |
| 7 | `wall_collapse` | Concrete fractures (`WALL_COLLAPSE_CONSTANTS`, `2.38m` tall bay) -> wall bay shears inward | Leaves 3-cluster rubble footprint (`aftermathClusters`); clearable via `WallCollapseController.js` |
| 8 | `falling_water_tank` | Groaning rusted brackets -> overhead tank plunges + directional water surge lane | Leaves tank debris & water surge; handled by `FallingWaterTankController.js` |
| 9 | `falling_suspended_machinery` | Straining hoist chain -> heavy industrial unit slams to floor | Leaves machinery obstruction; handled by `FallingSuspendedMachineryController.js` |
| 10 | `ventilation_duct_collapse` | Buckling sheet-metal air trunk -> crashes down across corridor | Leaves duct debris; clearable via `FallingVentilationDuctController.js` |

### 14.2 Safe Hazard Decoys & Coexistence Guarantees
- **Safe Decoys (`HAZARD_DECOYS`)**: Non-lethal visual fixtures mirroring floor grates, pipes, ducts, tanks, wiring, and wall bays (`maze-wall-collapse-decoys`) prevent players from trivially memorizing every trigger without observation.
- **Corridor-Sealing Prevention (`placementCoexistence.js`)**: Corridor-sealing hazards are validated against walkable graph connectivity (`getPocketBehindBlockedCells`) so they never permanently lock off keycards, start, or exit, and enemy spawns avoid hazard danger boxes/circles and water surge lanes.
- **Enemy Interactions**: Triggered collapses emit loud noise events that draw investigating enemies toward the disturbance.

---

## 15. Collectibles, Inventory and Item Definitions

Verified verbatim from `src/game/mechanics/collectiblesConfig.js`, `src/game/three/CollectibleManager.js`, and `src/game/three/collectiblePickup.js`.

### 15.1 Complete 13-Item Catalog (12 `COLLECTIBLE_TYPES` + `resonance_keycard`)
| ID | Display Label | Pool | Activation / Key | Effect & Exact Value | Duration | Stackable | Persisted in `state.inventory` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `resonance_keycard` | Resonance Keycard | Permanent | Auto on pickup | Unlocks Emergency Extraction Elevator (`+300` pts each) | Permanent | Counted (`keysCollected`) | Tracked separately |
| `soul_shards` | Soul Shards | Permanent | Auto on pickup | Increases score by `+125` pts | Instant | Yes | Yes |
| `health_capsule` | Health Capsule | Permanent | Auto (blocked if HP full) | Restores `+25%` max health (`+25 HP`) | Instant | No | Yes (stat count) |
| `echo_reveal` | Echo Reveal | Permanent | Auto on pickup | Highlights BFS shortest route to exit gate | `4500 ms` | Yes | Yes |
| `energy_cell` | Energy Cell | Optional (4/8) | Auto (blocked if battery full) | Restores `+30%` flashlight battery (`+30`) | Instant | No | Yes (stat count) |
| `spectral_compass` | Spectral Compass | Optional (4/8) | Auto on pickup | Magnetically pulls nearby Soul Shards toward player | `6000 ms` | No | Yes |
| `warding_charm` | Warding Charm | Optional (4/8) | Passive shield | Absorbs `1` enemy hit (stackable `wardingCharmsCount`) | Until hit | Yes | Yes |
| `spirit_lantern` | Spirit Lantern | Optional (4/8) | Auto on pickup | Illuminates area & reveals paths within `8` tiles (`32m`) | `8000 ms` | No | Yes |
| `phantom_veil` | Phantom Veil | Optional (4/8) | **Manual (`Q`)** | Conceals player from enemy detection | `4000 ms` | Yes | Yes |
| `time_fragment` | Time Fragment | Optional (4/8) | **Manual (`T`)** | Slows enemies within `8` tiles (`32m`) by `50%` | `5000 ms` | Yes | Yes |
| `watchers_eye` | Watcher's Eye | Optional (4/8) | **Manual (`F`)** | Reveals enemies through walls & on minimap within `10` tiles (`40m`) | `6000 ms` | Yes | Yes |
| `echo_pulse` | Echo Pulse | Optional (4/8) | **Manual (`E`)** | Emits shockwave stunning enemies within `6` tiles (`24m`) | `2000 ms` | Yes | Yes |
| `flare_ammo` | Flare Ammo | Independent scarce | Auto (blocked if `3/3`) | Restores `+2` Flare Gun rounds (clamped to `3`) | Instant | No | Tracked in `state.flareAmmo` |

### 15.2 Pickup Mechanics (`collectiblePickup.js`, `CollectibleManager.js`)
- Uses **swept-capsule horizontal distance testing** from `(prevPlayerPos -> currPlayerPos)` so sprinting past an item at `9.0 m/s` never skips collection.
- Conditional blocking: `health_capsule` (at `100/100 HP`), `energy_cell` (at `100/100` battery), and `flare_ammo` (at `3/3` flares) stay on the floor and display a non-blocking notice (`Health Full`, `Battery Full`, `Flare Ammo Full`).
- Non-shard collectibles award `+100` score each (`perCollectibleBonus = 100`).

---

## 16. Keycards, Locked Doors and Extraction

Verified from `src/game/generation/keycardPlacement.js`, `src/game/three/buildElevators.js`, `src/game/three/buildElevatorShafts.js`, `src/game/three/ElevatorExitSequence.js`, `src/game/three/ElevatorExtractionSequence.js`, `src/game/engine/levelArrivalSequence.js`, and `src/game/engine/elevatorLevelTransition.js`.

### 16.1 Broken Start Elevator Arrival (`ElevatorExitSequence.js`)
- Every level begins inside the **Broken Start Elevator** positioned at `maze.start` facing the opening corridor (`getStartCorridorDirection`: priority `East -> South -> North -> West`).
- Sparks, flickering cab light, mechanical brake jolt, doors pry open, and movement unlocks once arrival completes (`spawnSequenceStages.js`).
- Behind/above sits a vertical subterranean shaft rendered with `shaftDepthShader.js`.

### 16.2 Resonance Keycards & Locked Extraction Gate
- When `objectivesEnabled === true` (default), the **Emergency Extraction Elevator** at `maze.exit` is sealed with red emergency status beacons and locked blast doors.
- Approaching the locked gate displays a prioritized **Gate Locked** notice showing remaining required keycards.
- Collecting the final **Resonance Keycard** flips the extraction beacon from crimson (`#F43F5E`) to emerald (`#10B981`), plays an unlock resonance chime, displays **Extraction Gate Unlocked**, and updates `wayfinder.js` to route directly to `maze.exit`.

### 16.3 Emergency Extraction Sequence (`ElevatorExtractionSequence.js`)
- Stepping into the unlocked extraction cabin (or activating its call panel) locks controls, seals the bi-parting doors, shakes the cabin with ascending cable/motor audio, and fires `onExtractionComplete` -> `WIN_LEVEL`.
- Advancing to the next level runs `ElevatorTransitionOverlay.jsx` (`CLOSING_DOORS` -> `TRAVELING` -> `OPENING_DOORS`, `z-index: 950`) while the next level's 3D geometry is built cleanly off-screen.

---

## 17. Game Objectives and Win/Loss Conditions

Verified verbatim from `src/game/mechanics/scoring.js`, `src/game/mechanics/wayfinder.js`, and `src/game/engine/gameReducer.js`.

### 17.1 Win & Loss Conditions
- **Level Win**: Collect all `totalKeys` Resonance Keycards (when `objectivesEnabled === true`) and trigger extraction inside the Emergency Extraction Elevator at `maze.exit`.
- **Level Loss (Game Over)**: Player `health <= 0` from enemy attacks or environmental hazards. Displays Game Over summary (`buildGameOverSummary`: current level, cumulative score, keys, shards) with options to **Restart Level** or return to **Main Menu**.
- **Run Continuity**: Infinite sequential progression (`Level 1 -> Level 2 -> ... -> unbounded`).

### 17.2 Exact Progressive Par Time Formula (`calculateParTimeMs`)
```text
parTimeMs = max(15000,
  parMoves * 1250
  + 11000                                                         // baseBufferMs
  + totalKeys * 14000                                             // msPerKey
  + sqrt(max(0, rows * cols - 169)) * 360                         // dimensionAllowanceMs
  + effectiveEnemyUnits * 2500 * (1 + 0.45 * (L - 1)/(L - 1 + 20)) // enemyAllowanceMs
  + min(18000, effectiveHazardUnits * 450)                        // hazardAllowanceMs
  + round(14000 * (L - 1) / (L - 1 + 35))                         // highLevelAllowanceMs
)
```

### 17.3 Exact Progressive Score Formula (`calculateRunScore`)
- **Level Multiplier (`getLevelScoreMultiplier`)**:
  - `L = 1`: `1.00`
  - `L = 2..26`: `1 + (L - 1) * 0.12` (up to `4.00x` at Level 26)
  - `L >= 27`: `min(12, 4.00 + ln(1 + (L - 26)) * 0.25)`
- **Time Bonus Multiplier (`getLevelTimeBonusMultiplier`)**:
  - `L = 2..26`: `1 + (L - 1) * 0.08`
  - `L >= 27`: `min(12, 3.00 + ln(1 + (L - 26)) * 0.18)`
- **Time Factor (`timeRatio = completionTimeMs / parTimeMs`)**:
  - `<= 0.6`: `1.00`
  - `0.6..1.0`: linear `1.00 -> 0.75`
  - `1.0..2.5`: linear `0.75 -> 0.10`
  - `> 2.5`: `max(0, 0.10 - (timeRatio - 2.5) * 0.05)`
- **7 Score Components**:
  1. `baseScore = round(1500 * levelMultiplier)`
  2. `timeBonus = round(round(1400 * timeBonusMultiplier) * timeFactor)`
  3. `healthBonus = round(700 * (health / maxHealth))`
  4. `keycardBonus = keysCollected * 300` (if `objectivesEnabled`)
  5. `shardBonus = shardsCollected * 125`
  6. `collectibleBonus = nonShardCollectiblesCollected * 100`
  7. `damagePenalty = min(damageTaken * 4 + hitsTaken * 50, round(grossScore * 0.45))`
  - `levelScore = max(0, grossScore - damagePenalty)` (clamped to `Number.MAX_SAFE_INTEGER`).
  - Live HUD score stays 100% synchronized via `resolveAuthoritativeHudScore = levelBaseCumulativeScore + shardBonus + collectibleBonus + keycardBonus`.

### 17.4 Star Rating Thresholds (`calculateStarRating`)
Let `performanceRatio = clamp(((timeBonus + healthBonus - damagePenalty) / (maxTimeBonusForLevel + 700)) * keyCompletionFactor, 0, 1)`:
- **3 Stars**: `performanceRatio >= 0.72`
- **2 Stars**: `performanceRatio >= 0.42`
- **1 Star**: `0 <= performanceRatio < 0.42` (unless very poor completion: `rawSigned < 0`, incomplete objectives, or took damage with `performanceRatio < 0.14` and `timeRatio >= 2.75`)
- **0 Stars**: Fails thresholds above.

---

## 18. UI Screens, Menus and HUD

Verified verbatim from `src/styles/tokens.css`, `src/styles/components.css`, `src/styles/maze.css`, `src/components/game/*.jsx`, `src/components/auth/*.jsx`, `src/components/save/*.jsx`, and `src/components/settings/*.jsx`.

### 18.1 Visual Reference Capture Note
- **Live Headless Browser Screenshots**: **`UNVERIFIED` / Unavailable** in this execution environment (verified via shell check: no `chromium`, `chromium-browser`, `google-chrome`, or `playwright` binaries are installed). In strict compliance with accuracy requirements, no synthetic or AI-generated mock screenshots were substituted. Instead, exact verified CSS tokens, typography, z-index layering, responsive bounds, and structural ASCII wireframes are provided below to guarantee 1:1 visual parity.

### 18.2 Exact Lumen Vault Design Tokens (`src/styles/tokens.css`)
| Token | Standard Hex / Value | High-Contrast Override (`[data-high-contrast='true']`) | Usage |
| :--- | :--- | :--- | :--- |
| `--color-bg-void` | `#0C121C` | `#0C121C` | Page/viewport abyss background |
| `--color-bg-chamber` | `#182334` | `#05070B` | Modal/card primary stone surface |
| `--color-bg-elevated` | `#1F2D40` | `#1F2D40` | Buttons, HUD cards, inputs |
| `--color-bg-elevated-hover` | `#26374D` | `#26374D` | Hover surface |
| `--color-bg-recessed` | `#0E131D` | `#0E131D` | Inset tracks, progress bars, inputs |
| `--color-wall-body` | `#2A394F` | `#334155` | Tactile borders / minimap walls |
| `--color-wall-bevel` | `#3E5270` | `#94A3B8` | Highlighted stone edges |
| `--color-wall-shadow` | `#080D14` | `#080D14` | Deep shadows |
| `--color-border-stone` | `#2C3B52` | `#475569` | Default 1px card border |
| `--color-border-active` | `#4A6285` | `#94A3B8` | Focused / active border |
| `--color-backdrop` | `rgba(9, 13, 20, 0.8)` | `rgba(9, 13, 20, 0.8)` | Modal backdrop scrim |
| `--color-text-primary` | `#F1F5F9` | `#F1F5F9` | Primary headings & values |
| `--color-text-secondary` | `#94A3B8` | `#94A3B8` | Subtitles & labels |
| `--color-text-muted` | `#90A3B5` | `#90A3B5` | Muted metadata |
| `--color-text-inverse` | `#090D14` | `#090D14` | Dark text on amber/emerald buttons |
| `--color-player` | `#F59E0B` (hover `#FBBF24`, glow `#FDE68A`, lip `#B45309`) | Same | Primary CTA amber, stamina/warning |
| `--color-exit` | `#10B981` (glow `#6EE7B7`, lip `#047857`) | Same | Unlocked exit, score, healthy/carry |
| `--color-shard` | `#38BDF8` | Same | Level indicator, resonance cyan |
| `--color-start` | `#818CF8` | Same | Start marker, secondary accent |
| `--color-danger` | `#F43F5E` (hover `#FB7185`, lip `#9F1239`, text `#FFF1F2`) | Same | Critical HP, locked gate, delete |

- **Typography**:
  - Display: `'Space Grotesk', 'Trebuchet MS', 'Avenir Next', system-ui, sans-serif`
  - Body: `'Inter', system-ui, sans-serif`
  - Monospace (HUD numerals, timers, subtitles, coordinates): `'JetBrains Mono', ui-monospace, monospace`
- **Z-Index Stack**:
  - Base `1` -> Vignettes `2–4` -> Vitals `5` -> Manual Inventory `6` -> Board `10` -> Minimap `18` -> Subtitles `19` -> HUD `20` -> Notices `21–25` -> Crosshair & Fullscreen btn `25` -> Pause Screen `35` -> Backdrop `40` -> Modal `50` -> Toast `60` -> `ElevatorTransitionOverlay` `950` -> `StartTransitionOverlay` `1000`.

### 18.3 Complete Screen Inventory & Wireframes

#### A. Start Screen (`StartScreen.jsx`)
- Background: Full-bleed `src/assets/images/start_screen_background_1795627907701.jpg` covered by `linear-gradient(rgba(5,7,11,0.76), rgba(5,7,11,0.90))`.
- Top-right `AccountStatusBar` shown ONLY when signed in (email or guest); hidden when signed out.
- Center stack: Title `THE ABYSS` (clicking 7 times within `3.5s` triggers Developer Sandbox passcode prompt), tagline `"You were never meant to leave."`, 5 action buttons: `Start Game` (primary amber), `Load Game`, `Settings`, `How to Play`, `About / Credits`, plus optional 6th `Developer Sandbox` button once unlocked.

#### B. Active 3D Gameplay 6-Zone HUD (`MazeViewport3D.jsx`, `maze.css`)
```text
+---------------------------------------------------------------------------------------------------+
| [TOP-LEFT: .maze-vitals-hud]         [TOP-CENTER: Abilities & Notices]     [TOP-RIGHT: Controls]  |
| +-------------------------------+    +---+---+---+---+                     [FS] [Autosave Pill]   |
| | LEVEL 1         SCORE 0       |    | Q | T | F | E |                                            |
| | HP  [========] 100            |    | 0 | 1 | 0 | 2 |                                            |
| | STM [========] 100%           |    +---+---+---+---+                                            |
| | BAT [========] 100%  FLARE 3/3|    [Prioritized Notice Banner]                                  |
| | KEYS 0/2 (LOCKED)             |    [WRAITH INCAPACITATED 1:24]                                  |
| +-------------------------------+                                                                 |
| [Active Effects Badges: Time/Veil]                                                                |
|                                                                                                   |
|                                               .  (CenterCrosshair 5-6px, 7 states)                |
|                                          [Contextual Aim / Interact Hint]                         |
|                                                                                                   |
| [BOTTOM-LEFT: Minimap3D]             [BOTTOM-CENTER: Hiding / Interact]    [BOTTOM-RIGHT: Equip]  |
| [Wayfinder Hint Banner]              [HIDDEN · Locker | 18s | Bar]         [Subtitles (max 6)]    |
| +---------------------+              [Left-Click: Interact / RMB: Exit]    +--------------------+ |
| | Fog-of-War Canvas   |                                                    | 1 HANDS | 2 FLARE  | |
| | 154x124 logical     |                                                    | 3/3 · Ready RMB Aim| |
| +---------------------+                                                    +--------------------+ |
+---------------------------------------------------------------------------------------------------+
```
- **Vitals Threshold States**:
  - Health: `<= 55` amber warning, `<= 25` crimson critical pulse; cyan immunity pulse during `1.2s` post-hit iframe; `-N` floating damage popup for `800ms`.
  - Stamina: `<= 30%` amber warning, exhausted crimson pulse (mutated via direct DOM ref at 60fps).
  - Battery: `<= 45%` amber warning, `<= 20%` critical pulse (mutated via direct DOM ref at 60fps).
- **CenterCrosshair 7 Visual States (`centerCrosshairState.js`)**:
  1. `normal`: `5px` `#ffffff`
  2. `valid_target`: `6px` `#5eead4`
  3. `carrying`: `#6ee7b7`
  4. `invalid_placement`: `#fb7185`
  5. `weapon_ready`: `#fdba74`
  6. `weapon_aiming`: `5px` `#fb923c` with `4px` amber outer ring
  7. `weapon_needs_reload`: `#f59e0b`
- **Minimap3D (`Minimap3D.jsx`)**: Responsive container `clamp(124px, min(11vw, 19vh), 184px)`, aspect `160/130`, logical canvas `154×124` scaled by DPR; draws explored walls/paths, start/exit markers, uncollected keycards in explored cells, optional wayfinder path dots, player directional arrow, and live enemy blips while `Watcher's Eye` is active.
- **AudioSubtitlesOverlay (`AudioSubtitlesOverlay.jsx`, `subtitleQueue.js`)**: Bottom-right, max `6` lines, `4500ms` lifetime, priority-evicting queue, `11px` JetBrains Mono.

#### C. Pause Screen, Victory Modal, Transition Overlays & Developer Sandbox
- **`PauseScreen.jsx` (`z-index: 35`)**: Title `GAME PAUSED`, 2-column action grid (`Save Game`, `Load Game`, `Abilities`, `Settings`, `How to Play`, `About / Credits`, `Restart`, sandbox `Diagnostics` / `Configure Sandbox`, `Main Menu`, and full-width primary amber `Resume` auto-focused).
- **`VictoryModal.jsx`**: Level banner (`Level N -> Level N+1`), `StarRating` (0–3 stars), `Under Par` / `No Damage` badges, 7-row breakdown (`Base`, `Time`, `Survival`, `Keys`, `Shards`, `Items`, `-Penalty`), 6 stat cards (`Level Score`, `Cumulative Score`, `Completion Time`, `Par Time`, `Soul Shards`, `Time Bonus`), actions: `Next Level`, `Replay Level`, `Main Menu`.
- **`StartTransitionOverlay.jsx` (`z-index: 1000`)**: 4 descent steps (`SURFACE LEVEL`, `LEVEL -1`, `LEVEL -2`, `LEVEL -3`), `700ms`/step (`90ms` reduced motion), `minDurationMs = 2600ms` (`320ms` reduced motion), `10000ms` safety cap, CRT scanlines + vibration.
- **`ElevatorTransitionOverlay.jsx` (`z-index: 950`)**: `CLOSING_DOORS`, `TRAVELING`, `OPENING_DOORS` with bi-parting `50.5%` steel doors, hazard stripes, cyan center seam, level counter & progress bar.
- **`DeveloperSandboxView.jsx` + `ManualGridEditorModal.jsx` + `SandboxDiagnosticsModal.jsx`**: Accessed via 7 rapid title clicks within `3.5s` + passcode (`sandboxAccess.js`); allows toggling all 5 categories, custom per-item quantities, 9 placement preferences, 2D manual cell painting, seed override (`1..2147483647`), live diagnostics modal, and HUD `TEST BRIGHTNESS` toggle.

---

## 19. Audio Architecture and Sound Assets

Verified from `src/game/three/HorrorAudioEngine.js`, `src/game/three/audioSynthesis.js`, `src/game/three/playerVocalSystem.js`, `src/game/three/sharedAudioContext.js`, `StartScreenAmbienceController.js`, and `PauseMenuAmbienceController.js`.

### 19.1 Zero External Audio Files — 100% Procedural Web Audio DSP
- **There are ZERO `.mp3`, `.wav`, `.ogg`, or `.m4a` files anywhere in the repository.**
- Every sound effect, ambience layer, horror stinger, enemy vocalization, reload foley, elevator rumble, and player breathing sound is synthesized in real time via Web Audio API nodes (`OscillatorNode`, `AudioBufferSourceNode` procedural noise buffers, `BiquadFilterNode`, `WaveShaperNode`, `GainNode`, `DelayNode`, `PannerNode` / `StereoPannerNode`, `DynamicsCompressorNode`).

### 19.2 Mixer Bus Graph & Mastering (`HorrorAudioEngine.js`)
```text
[ambienceGain] ---------------------------------------------------+
[musicGain (dynamic chase/tension layers)] -----------------------+
[effectsGain]                                                     |
  ├── footstepSubBus (with optional delay reverb footstepEchoes)  +--> [masterGain] --> [DynamicsCompressor] --> destination
  ├── weaponFoleySubBus (flare fire + 5 reload audio events)      |    threshold: -14dB, knee: 18, ratio: 6
  ├── hazardSubBus (collapses, steam hiss, electrical buzz, pit)  |
  ├── enemySubBus (spatial HRTF/equalpower Panner + occlusion)    |
  └── uiCollectibleSubBus (pickups, keycard chime, gate unlock)   |
[_ambientReverbInput] (feedback delay cavern reverb) -------------+
```
- **Default Volumes (`DEFAULT_AUDIO_VOLUMES`)**: `master: 0.85`, `ambience: 0.55`, `effects: 0.85`, `music: 0.60`, `muted: false`.
- **Audio Options (`DEFAULT_AUDIO_OPTIONS`)**: `subtitles: false`, `spatialAudio: true`, `footstepEchoes: true`.

### 19.3 Spatial Audio, 2D Wall Occlusion & Voice Caps
- **3D Panner Parameters**: `refDistance = 1.8 m`, `maxDistance = 22.0 m`, `rolloffFactor = 1.45` (falls back to 2D stereo/mono attenuation if `spatialAudio === false`).
- **Real-Time 2D Ray Wall Occlusion**: Steps a 2D ray from listener `(playerX, playerZ)` to sound emitter `(srcX, srcZ)` at `0.45 m` increments counting maze wall crossings `n`:
  - Gain attenuation: `max(0.08, 0.45^n)`
  - Low-pass cutoff filter: `max(420 Hz, 1800 / 1.75^(n - 1))` for `n >= 1`
- **Concurrency Caps (`ENEMY_AUDIO_LIMITS`)**: Limits simultaneous enemy vocalizations/footsteps to prevent Web Audio voice starvation and distortion during 16–24 enemy late levels.
- **Player Vocal Synthesis (`playerVocalSystem.js`)**: Formant-filtered noise & glottal pulses for idle breathing, sprint panting (scales with exhaustion), sudden fear gasps, and injury groans.
- **Screen Ambience Controllers**: `StartScreenAmbienceController.js` (corridor wind/low drone) and `PauseMenuAmbienceController.js` (muted subterranean hum), sharing the singleton `sharedAudioContext.js` unlocked on first user gesture.
- **Dev Audition Panel**: `MazeViewport3D.jsx` contains a hidden developer audition utility (`showDevAuditionPanel`) with 11 test audio presets.

---

## 20. Visual Effects, Shaders, Lighting and Materials

Verified from `src/game/three/shaftDepthShader.js`, `src/game/three/mazeSurfaceTextures.js`, `src/game/three/buildCeilingLights.js`, `src/game/three/buildEnvironment.js`, `src/game/three/HorrorDirector.js`, and `src/game/three/highContrastOutlines.js`.

### 20.1 Custom GLSL Shaders (`onBeforeCompile`)
1. **Vertical Shaft Abyss Fade (`shaftDepthShader.js`)**:
   - Injects a world-space vertical coordinate (`vShaftWorldY`) into `MeshStandardMaterial` via `onBeforeCompile`.
   - Smoothly fades upper/lower subterranean elevator shaft walls into abyssal blackness (`#05080f`) so vertical shafts appear bottomless without expensive geometry depth.
2. **World-Space Concrete & Weathering Shader (`mazeSurfaceTextures.js`)**:
   - Generates procedural `CanvasTexture` albedo, roughness, and bump maps (poured concrete panels, industrial tiles, water stains, rust streaks, floor grime, facility graffiti markings).
   - Uses custom shader injection / UV world-space variation so repeated concrete wall chunks do not show obvious grid tiling.

### 20.2 Lighting Architecture & Dynamic Budgets
- **Ambient / Hemisphere Fill (`buildEnvironment.js`)**: Dim cold blue-slate subterranean fill + PMREM `RoomEnvironment` (`environmentIntensity = 0.13`) so unlit corridors stay legible yet oppressive.
- **Player Flashlight (`MazeSceneEngine.js`)**: `SpotLight` (`intensity: 11.5`, `distance: 48`, `angle: 0.31*PI`, `penumbra: 0.62`), shadow-casting on `high`/`balanced` presets.
- **Overhead Industrial Ceiling Lights (`buildCeilingLights.js`)**:
  - Fixtures categorized into **working**, **flickering**, and **burned-out**.
  - Strict dynamic `SpotLight`/`PointLight` pool bound to the closest active fixtures around the player to stay within mobile/desktop WebGL uniform limits, plus occasional `HorrorDirector` power dips/outages.
- **Flare Projectile Lights**: Hard-capped at `MAX_ACTIVE_FLARE_LIGHTS = 2` dynamic orange-red point lights (`0xff5226` / `0xff6b35` / `0xff4d2e`).
- **Enemy Glow Lights**: Capped by graphics preset (`maxEnemyLights`: `0` Performance, `1` Balanced, `2` High).
- **Spirit Lantern Boost**: Temporarily expands local warm illumination radius (`8` tiles / `32m`) for `8.0s`.

### 20.3 Horror Director & Post/Overlay Effects (`HorrorDirector.js`, `maze.css`)
- **Tension Pacing (`HORROR_INTENSITY_PRESETS` in `threeConfig.js`)**:
  | Preset | Enabled | Initial Delay | Cooldown (Min–Max) | Scripted Cooldown | Light Dip Depth | Silhouette Opacity |
  | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
  | `off` | `false` | `∞` | `∞` | `∞` | `0` | `0` |
  | `low` | `true` | `10.0 s` | `18.0 – 28.0 s` | `75.0 s` | `0.42` | `0.45` |
  | `medium` | `true` | `6.0 s` | `10.5 – 18.0 s` | `55.0 s` | `0.68` | `0.62` |
  | `high` | `true` | `3.5 s` | `5.5 – 10.5 s` | `38.0 s` | `0.86` | `0.78` |
- **Screen Vignettes (`maze.css`, `z-index: 2–4`)**: Low-health red pulse vignette, damage impact flash, hiding enclosure darkness vignette, Phantom Veil spectral cyan-indigo edge glow, Time Fragment desaturated chrono tint, and Watcher's Eye detection pulse.
- **High-Contrast Outlines (`highContrastOutlines.js`)**: When `graphics.highContrast === true`, attaches high-visibility edge outlines to interactive entities, collectibles, hiding spots, and enemies.

---

## 21. Authentication and Guest Accounts

Verified from `src/services/firebase.js`, `src/context/AuthContext.jsx`, `src/context/authErrors.js`, `src/components/auth/AuthModal.jsx`, and `src/components/auth/AccountStatusBar.jsx`.

### 21.1 Supported Auth Providers (Firebase Auth — Spark Plan)
1. **Email & Password (`createUserWithEmailAndPassword` / `signInWithEmailAndPassword`)**: Full permanent account with cross-device cloud saves and settings sync.
2. **Anonymous Guest Accounts (`signInAnonymously`)**:
   - Triggered via **"Play as Guest"** in `AuthModal`.
   - Provisions a real Firebase anonymous `uid` so guests still get full Firestore save slots (`autosave` + `slot_1..slot_5`) and settings sync under `players/{uid}/...` on the current device.
3. **In-Place Guest Account Upgrade (`linkWithCredential`)**:
   - Anonymous users see an **"Upgrade Account"** button in `AccountStatusBar` / `AuthModal`.
   - Calls `EmailAuthProvider.credential(email, password)` + `linkWithCredential(auth.currentUser, credential)`, converting the anonymous account into a permanent Email/Password account **while preserving the exact same `uid`**, so all existing saves and settings migrate automatically with zero Firestore copying.
4. **Sign Out & Auth Error Mapping (`authErrors.js`)**:
   - Cleanly translates Firebase Auth errors (`auth/email-already-in-use`, `auth/wrong-password`, `auth/invalid-credential`, `auth/weak-password`, `auth/too-many-requests`, `auth/network-request-failed`, `auth/credential-already-in-use`, etc.) into concise UI messages.
5. **Graceful Unconfigured Mode**:
   - If any of the 6 `VITE_FIREBASE_*` environment variables are missing, `isFirebaseConfigured` is `false`; the game still runs fully offline using `localStorage` for settings while disabling cloud save writes gracefully.

---

## 22. Cloud Storage and Firestore Data Architecture

Verified from `src/services/firebase.js`, `src/services/cloudSaveService.js`, `src/services/cloudSettingsService.js`, and `/firestore.rules`.

### 22.1 Spark Free-Plan Discipline
- **Used Services**: Firebase Authentication + Cloud Firestore **only**.
- **Explicitly Unused Services**: Zero Firebase Storage, zero Cloud Functions, zero Analytics/Crashlytics, zero realtime `onSnapshot` listeners.
- **Quota Conservation**: All reads/writes are explicit point operations (`getDoc`, `getDocs`, `setDoc`, `deleteDoc`). Settings writes are debounced (`700ms`) and digest-deduplicated (`computeSettingsDigest`); autosaves are throttled and state-signature-deduplicated (`autosaveController.js`).

### 22.2 Exact Firestore Document Paths
```text
players/{uid}/
├── saves/
│   ├── autosave          # Dedicated automatic checkpoint document
│   ├── slot_1            # Manual save slot 1
│   ├── slot_2            # Manual save slot 2
│   ├── slot_3            # Manual save slot 3
│   ├── slot_4            # Manual save slot 4
│   └── slot_5            # Manual save slot 5
└── settings/
    └── preferences       # Unified v2 user settings document
```
- **Default Deny**: Every other collection/path in Firestore is explicitly denied by `firestore.rules`.

---

## 23. Save Slots and Save Data Schemas

Verified from `src/services/cloudSaveService.js`, `src/game/engine/autosaveController.js`, `src/game/engine/cloudSaveRestoration.js`, and `firestore.rules`.

### 23.1 Slot Topology & Size Limits
- **Allowed Slot IDs**: `'autosave'`, `'slot_1'`, `'slot_2'`, `'slot_3'`, `'slot_4'`, `'slot_5'` (6 total slots per UID).
- **Hard Payload Caps**:
  - `MAX_SAVE_DOCUMENT_BYTES = 65536` (64 KiB; typical compact save is **1.5–4 KiB**).
  - `MAX_SLOT_NAME_LENGTH = 64` characters.
  - `MAX_REMAINING_IDS = 512` IDs per collectible/keycard array.
  - `MAX_COMPLETED_LEVEL_SCORE_ENTRIES = 200` history records.
  - **Developer Sandbox Guard**: Sandbox runs (`isSandbox === true`) are strictly blocked from saving to cloud slots.

### 23.2 Deterministic Compact Save Payload (`schemaVersion: 1`)
The save document intentionally **omits** the 2D maze grid matrix, 3D geometries, and transient rendering objects. Instead, `cloudSaveRestoration.js` regenerates the exact maze deterministically from `{ baseSeed, seed, currentLevel, objectivesEnabled }`, strips out already-collected item/keycard IDs, restores player world pose/camera orientation, restores health/stamina/battery/flareAmmo/chamberLoaded/activeEffects/inventory/exploredCells, and re-applies incapacitated enemy countdowns.

```json
{
  "schemaVersion": 1,
  "slotId": "slot_1",
  "slotType": "manual",
  "slotName": "Level 6 — Mid-run",
  "savedAt": "Timestamp (serverTimestamp)",
  "savedAtMs": 1730000000000,
  "progression": {
    "currentLevel": 6,
    "baseSeed": 409217,
    "seed": 192837465,
    "objectivesEnabled": true,
    "elapsedMs": 142500,
    "cumulativeScore": 8450,
    "levelBaseCumulativeScore": 7900,
    "completedLevelScores": [
      { "level": 1, "score": 2150, "stars": 3, "completionTimeMs": 48200 }
    ]
  },
  "player": {
    "position": { "x": 12.4, "y": 0, "z": -8.1 },
    "yaw": 1.57,
    "pitch": -0.05,
    "health": 75,
    "maxHealth": 100,
    "stamina": 88,
    "flashlightOn": true,
    "flashlightBattery": 64,
    "damageTaken": 25,
    "hitsTaken": 1,
    "cameraMode": "first-person",
    "weaponSlot": "flare_gun",
    "flareAmmo": 2,
    "flareChamberLoaded": true
  },
  "collectibles": {
    "keysCollected": 1,
    "totalKeys": 2,
    "collectedKeycardIds": ["keycard-1"],
    "collectedItemIds": ["soul_shards-1", "phantom_veil-1"],
    "shardsCollected": 3,
    "nonShardCollectiblesCollected": 2,
    "inventory": {
      "health_capsule": 0, "soul_shards": 3, "spectral_compass": 0,
      "phantom_veil": 1, "energy_cell": 0, "warding_charm": 1,
      "time_fragment": 0, "watchers_eye": 0, "echo_pulse": 0,
      "spirit_lantern": 0, "echo_reveal": 0
    },
    "activeEffects": {
      "echoRevealRemainingMs": 0, "phantomVeilRemainingMs": 0,
      "spectralCompassRemainingMs": 0, "wardingCharmsCount": 1,
      "timeFragmentRemainingMs": 0, "watchersEyeRemainingMs": 0,
      "spiritLanternRemainingMs": 0
    }
  },
  "world": {
    "exploredCells": ["1,1", "1,2", "2,2"],
    "incapacitatedEnemies": [
      { "id": "wraith-1", "type": "wraith", "remainingSec": 54.2 }
    ]
  }
}
```
> **Critical Discrepancy Note**: `cloudSaveService.js` allows up to `MAX_SAVED_INCAPACITATED_ENEMIES = 32` entries in `incapacitatedEnemies`, whereas `/firestore.rules` strictly enforces `<= 9` entries (`enemies.size() <= 9`). See Sections 25 and 30.1.

---

## 24. Settings and User Preferences

Verified verbatim from `src/utils/persistence.js`, `src/services/cloudSettingsService.js`, `src/hooks/useCloudSettingsSync.js`, `src/components/settings/SettingsView.jsx`, and `src/components/settings/settingsConfig.js`.

### 24.1 Unified Settings Schema v2 (`SETTINGS_SCHEMA_VERSION = 2`)
Persisted locally under `the-abyss:settings:v1` (with sync metadata in `the-abyss:settings-meta:v1`) and remotely in `players/{uid}/settings/preferences` (`MAX_SETTINGS_DOCUMENT_BYTES = 16384`, typical ~800 bytes):

| Category | Key | Type / Range | Default | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **`audio`** (8 keys) | `master` | `number [0..1]` | `0.85` | Master bus gain |
| | `ambience` | `number [0..1]` | `0.55` | Subterranean drone & wind bus |
| | `effects` | `number [0..1]` | `0.85` | Foley, hazards, enemies, UI bus |
| | `music` | `number [0..1]` | `0.60` | Dynamic tension/chase music bus |
| | `muted` | `boolean` | `false` | Global mute toggle |
| | `spatialAudio` | `boolean` | `true` | 3D PannerNode vs stereo attenuation |
| | `footstepEchoes` | `boolean` | `true` | Cavern delay echo on footsteps |
| | `subtitles` | `boolean` | `false` | Enables `AudioSubtitlesOverlay` |
| **`controls`** (6 keys) | `mouseSensitivity` | `number [0.0005..0.01]` | `0.0022` | Desktop look rad/px |
| | `touchLookSensitivity` | `number [0.5..5.0]` | `1.8` | Retained in schema v2 (hidden on web UI; ready for Android!) |
| | `invertY` | `boolean` | `false` | Inverts vertical look pitch |
| | `touchControls` | `'auto' \| 'always' \| 'off'` | `'auto'` | Retained in schema v2 (hidden on web UI; ready for Android!) |
| | `touchHaptics` | `boolean` | `true` | Retained in schema v2 (`haptics.js` / Expo Haptics!) |
| | `keyBindings` | `object (14 keys)` | See §24.2 | Conflict-checked custom keybinds |
| **`graphics`** (5 keys) | `qualityPreset` | `'performance' \| 'balanced' \| 'high'` | `'high'` | Controls DPR cap, shadows, particles, enemy lights |
| | `antialias` | `boolean` | `true` | WebGL MSAA |
| | `volumetricFog` | `boolean` | `true` | Atmospheric fog & dust depth |
| | `particlesEnabled` | `boolean` | `true` | Dust motes, sparks, flare embers |
| | `highContrast` | `boolean` | `false` | Sets `[data-high-contrast='true']` & 3D entity outlines |
| **`gameplay`** (9 keys) | `cameraMode` | `'first-person' \| 'third-person'` | `'first-person'` | Default spawn perspective |
| | `thirdPersonCameraMode` | `'character-follow' \| 'free-look'` | `'character-follow'` | TP orbit style |
| | `fieldOfView` | `number [55..85]` step `5` | `65` | Baseline vertical FOV degrees |
| | `cameraShake` | `boolean` | `true` | Impact/collapse/elevator trauma shake |
| | `scareIntensity` | `'off' \| 'low' \| 'medium' \| 'high'` | `'medium'` | `HorrorDirector` pacing preset |
| | `visualScaresEnabled` | `boolean` | `true` | Shadow silhouettes & light dips |
| | `reducedMotion` | `boolean` | `prefers-reduced-motion` | Reduces head-bob, shake, transition durations |
| | `wayfinderGuide` | `boolean` | `true` | BFS path dots on Minimap3D & HUD banner |
| | `autosaveEnabled` | `boolean` | `true` | Automatic cloud checkpointing |

### 24.2 Complete 14 Customizable Keybindings + Reserved Fixed Keys (`threeConfig.js`)
- **14 Customizable Bindings (`DEFAULT_KEY_BINDINGS`)**:
  `moveForward: 'w'`, `moveBackward: 's'`, `moveLeft: 'a'`, `moveRight: 'd'`, `sprint: 'shift'`, `flashlight: 'l'`, `wayfinder: 'h'`, `reloadFlare: 'r'`, `phantomVeil: 'q'`, `timeFragment: 't'`, `watchersEye: 'f'`, `echoPulse: 'e'`, `cycleCameraDistance: 'v'`, `pause: 'p'`.
- **Automatic Legacy Migration (`normalizeKeyBindings`)**: Migrates pre-flare-gun configs where `watchersEye` was `'r'` -> assigns `watchersEye: 'f'` and `reloadFlare: 'r'`, drops retired `fireFlare`.
- **Reserved Fixed Controls**: `C` (toggle FP/TP camera), `Escape` (pause / close modal), `1` / `2` / Mouse Wheel (weapon slot switching), `LMB` (fire flare / interact / hide / pick up / carry prop), `RMB` (aim down sights / exit hiding / release prop).

### 24.3 Cloud Settings Sync State Machine (`useCloudSettingsSync.js`)
- Debounces local changes by `CLOUD_SETTINGS_DEBOUNCE_MS = 700ms`.
- Tracks `lastSyncedUid`, `pendingSyncUid`, `lastSyncedDigest`, `dirtyGuestEdits`, and `guestSnapshot` in `the-abyss:settings-meta:v1` so switching accounts never leaks User A's preferences into User B's cloud profile.
- Preserves `createdAt` across all updates (`cloudSettingsService.js`).
- Retries failed offline writes up to `MAX_OFFLINE_SYNC_RETRIES = 3` and flushes pending edits on `pagehide`, `visibilitychange`, and `online` browser events.

---

## 25. Firebase Security Rules and Access Restrictions

Verified verbatim from `/firestore.rules` (702 lines).

### 25.1 Access Control Model
- **Strict Ownership**: `request.auth != null && request.auth.uid == uid` required for all `read`, `create`, `update`, `delete` operations under `players/{uid}/saves/{slotId}` and `players/{uid}/settings/preferences`.
- **Zero Cross-User Access**: No user can list or read another UID's documents.
- **Default Deny**: `match /{document=**} { allow read, write: if false; }`.

### 25.2 Strict Server-Side Schema Enforcement
- **Save Documents (`players/{uid}/saves/{slotId}`)**:
  - `slotId` must match `'autosave'` or `'slot_[1-5]'`.
  - Validates exact top-level key whitelist, `schemaVersion == 1`, finite numeric bounds for level/seed/health/stamina/battery/flareAmmo (`0..3`)/scores, `slotName.size() <= 64`, array caps on collected IDs and `completedLevelScores`, and `savedAt == request.time`.
  - **CRITICAL RULE CONSTRAINT (`isValidEnemyList`, lines 134–165)**: Explicitly validates `enemies.size() <= 9` using unrolled index assertions (`enemies[0]` through `enemies[8]`). This conflicts with `MAX_SAVED_INCAPACITATED_ENEMIES = 32` in client code (see Section 30.1).
- **Settings Document (`players/{uid}/settings/preferences`)**:
  - Exact key whitelists for `audio` (8 keys), `controls` (6 keys + exact 14 `keyBindings` keys), `graphics` (5 keys), `gameplay` (9 keys), `schemaVersion == 2`.
  - Enforces immutable `createdAt` on updates (`request.resource.data.createdAt == resource.data.createdAt`) and `updatedAt == request.time`.
  - Validates exact numeric ranges (`master/ambience/effects/music` in `0..1`, `mouseSensitivity` in `0.0005..0.01`, `touchLookSensitivity` in `0.5..5.0`, `fieldOfView` in `55..85`), enum whitelists (`qualityPreset`, `cameraMode`, `thirdPersonCameraMode`, `scareIntensity`, `touchControls`).

---

## 26. Performance Optimizations

Verified from `src/game/three/spatialChunking.js`, `geometryOptimization.js`, `sharedResources.js`, `MazeSceneEngine.js`, `buildCeilingLights.js`, and `vite.config.js`.

1. **Spatial Chunking (`spatialChunking.js`)**:
   - Mazes with `dim <= 13` render as one compact unit (`smallMazeMaxDim = 13`); larger mazes partition into `maxChunkCells = 9` grid chunks (up to `6 × 6 = 36` chunks at `51 × 51`) when triangle count exceeds `minTrianglesToChunk = 900`.
   - Static geometries within each chunk sharing a material are merged via `geometryOptimization.js` to slash WebGL draw calls.
2. **Fog-Distance Visibility Culling (`MazeSceneEngine.js`)**:
   - Dynamically hides chunks, props, hazards, collectibles, and distant lights beyond fog horizon (`48–68 m`), avoiding unnecessary vertex/fragment shading.
3. **Dynamic Light Pooling**:
   - Ceiling lights (`buildCeilingLights.js`) dynamically re-assign a small pool of real Three.js lights to the nearest active corridor fixtures.
   - Flare lights capped at `MAX_ACTIVE_FLARE_LIGHTS = 2`; enemy lights capped at `0 / 1 / 2` by graphics preset.
4. **Reference-Counted Shared Resource Pool (`sharedResources.js`)**:
   - Caches procedural textures, materials, and base geometries across entities and disposes GPU buffers cleanly on level rebuild/unmount.
5. **Zero-Allocation Hot Paths**:
   - Reuses pre-allocated `THREE.Vector3`, `THREE.Quaternion`, `THREE.Raycaster`, and output objects (e.g., `evaluateFlareReloadTimeline(t, out)`) inside the 60fps loop to minimize GC stutter.
6. **Direct DOM Telemetry Updates (`MazeViewport3D.jsx`)**:
   - 60fps stamina bar, battery bar, and hiding exposure progress mutate DOM refs directly rather than calling React `setState`.
7. **Software WebGL Adaptive Throttle (`MazeSceneEngine.js`)**:
   - Detects software WebGL renderers (`SwiftShader`, `llvmpipe`, etc.) and switches from uncapped `requestAnimationFrame` to an adaptive `setTimeout` cadence (`32–180ms` active, `200ms` paused).
8. **Bundle Splitting (`vite.config.js`)**:
   - Splits `vendor-three`, `vendor-firebase`, and `vendor-react`, and lazy-loads heavy modals (`DeveloperSandboxView`, `SettingsView`, `SaveLoadView`, etc.) behind `LazyChunkBoundary.jsx`.

---

## 27. Error Handling and Recovery

Verified from `src/components/common/RootErrorBoundary.jsx`, `src/components/common/LazyChunkBoundary.jsx`, `src/game/engine/cloudSaveRestoration.js`, and `src/services/cloudSaveService.js`.

1. **Top-Level Crash Recovery (`RootErrorBoundary.jsx`)**:
   - Immediately releases `document.exitPointerLock()` on crash so the user's cursor is never trapped.
   - Classifies errors into `MODULE_LOAD_FAILURE` (stale deploy chunk error) vs. `RENDER_INTERRUPT`.
   - Preserves authentication, local settings, and cloud saves; offers **Try Again**, **Return to Start Screen**, and **Reload Application**.
   - Includes a secondary try/catch inline-styled recovery UI in case stylesheets themselves fail.
2. **Lazy Chunk Boundary (`LazyChunkBoundary.jsx`)**:
   - Isolates failures in lazy-loaded secondary panels (Settings, Save/Load, Sandbox) without crashing an active 3D run.
3. **WebGL Context Loss (`MazeSceneEngine.js`)**:
   - Listens for `webglcontextlost` (`event.preventDefault()`) and `webglcontextrestored` to pause cleanly and recover without corrupting run state.
4. **Corrupted Save / Settings Resilience**:
   - `sanitizeAllSettings()` and `cloudSaveRestoration.js` validate every field, clamp out-of-range values, migrate legacy schemas, and fall back to safe spawn positions if a saved coordinate is invalid or inside a wall.

---

## 28. Complete Game Configuration and Constants

Consolidated single-reference table of every core gameplay, physics, progression, and system constant verified from source:

| Domain | Constant | Value | Source File |
| :--- | :--- | :--- | :--- |
| World | `CELL_SIZE` / `WALL_HEIGHT` | `4.0 m` / `4.0 m` | `src/game/world/worldCoords.js` |
| Maze | `MIN_MAZE_DIMENSION` / `DEFAULT_BASE_MAZE_DIMENSION` / `MAX_MAZE_DIMENSION` | `5` / `13` / `51` (odd) | `src/game/generation/mazeConfig.js` |
| Maze | `MIN_BRAID_FACTOR` / `maxBraidFactor` / `MAX_BRAID_FACTOR` | `0` / `0.34` / `0.35` | `mazeConfig.js`, `levelProgression.js` |
| Seed | `INITIAL_BASE_SEED` | `409217` | `src/game/mechanics/levelProgression.js` |
| Player | Walk / Sprint / Radius / Step / Gravity / Max Fall | `5.5 m/s` / `9.0 m/s` / `0.75 m` / `0.38 m` / `24.0 m/s²` / `12.0 m/s` | `src/game/three/MazeSceneEngine.js` |
| Vitals | Health Max / Immunity / Stamina Max / Drain / Regen / Delay / Exhaust Clear | `100` / `1.2 s` / `100` / `32/s` / `42/s` / `0.7 s` / `>=35` | `src/game/three/MazeSceneEngine.js` |
| Flashlight | Battery Max / Drain / Recharge / Intensity / Dist / Angle / Penumbra | `100` / `4.0/s` / `12.0/s` / `11.5` / `48 m` / `0.31π` / `0.62` | `src/game/three/MazeSceneEngine.js` |
| Camera | FOV Default / Range / TP Close / Medium / Far | `65°` / `55°–85°` (step 5) / `2.4 m` / `4.2 m` / `6.2 m` | `src/game/three/threeConfig.js` |
| Flare Gun | Start / Max / Pickup Reward / Max Pickups/Lvl / Cooldown / Draw / Holster / Reload | `3` / `3` / `+2` / `3` / `0.45 s` / `0.28 s` / `0.22 s` / `1.65 s` | `src/game/mechanics/flareGunConfig.js` |
| Flare Physics | Speed / Gravity / Radius / Max Life / Max Dist / Commit `t` / Max Lights | `24.0 m/s` / `2.6 m/s²` / `0.08 m` / `1.85 s` / `32.0 m` / `0.70` / `2` | `src/game/mechanics/flareGunConfig.js` |
| Incapacitation | Wraith/Phantom `90s..25s`, Revenant `45s..12s` (L1..L30+) | Interpolated by level | `src/game/mechanics/flareGunConfig.js` |
| Hiding | Types / Active per Level / Min per Type / Default Interact Range | `8` / `4` / `2` / `2.35 m` | `src/game/mechanics/hidingConfig.js` |
| Hazards | Standard Types / Max Total / Max Walkable Ratio | `10` / `60` / `0.35` | `hazardTypes.js`, `levelProgression.js` |
| Enemies | Archetypes / Max Total / Max Walkable Ratio | `3` / `24` / `0.22` | `enemyPlacement.js`, `levelProgression.js` |
| Collectibles | Permanent / Optional Selected / Total Items Cap / Max Keycards | `4` / `4 of 8` / `64` / `8` | `collectiblesConfig.js`, `levelProgression.js` |
| Scoring | Base / Max Time / Max Health / Key / Shard / Item / Damage Penalty | `1500` / `1400` / `700` / `300` / `125` / `100` / `4/hp + 50/hit` (cap 45%) | `src/game/mechanics/scoring.js` |
| Stars | 3-Star / 2-Star / 1-Star thresholds | `0.72` / `0.42` / `0.14` | `src/game/mechanics/scoring.js` |
| Audio | Compressor / Spatial Ref / Max / Rolloff / Wall Occlusion Step | `-14dB, 18, 6:1` / `1.8 m` / `22 m` / `1.45` / `0.45 m` | `src/game/three/HorrorAudioEngine.js` |
| Cloud | Save Cap / Settings Cap / Debounce / Retries / Manual Slots | `64 KiB` / `16 KiB` / `700 ms` / `3` / `5 + autosave` | `cloudSaveService.js`, `cloudSettingsService.js` |
| Sandbox | Global Cap / Hazards / Collectibles / Hiding / Enemies / Env Caps / Max Seed | `200` / `40` / `70` / `32` / `24` / `120` / `2147483647` | `src/game/sandbox/sandboxConfig.js` |

---

## 29. Build and Deployment Procedures

Verified from `/package.json`, `/vite.config.js`, `/vercel.json`, `/firebase.json`, and `/.env.example`.

### 29.1 Environment Variables (`/.env.example`)
Six public Vite client variables configure Firebase:
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`
*(Live production values and Firebase Console configuration are external to the repository and therefore **`UNVERIFIED`**.)*

### 29.2 Local Development & Production Build
- Install dependencies: `npm install` (or `bun install`, note `/bun.lock` is present in root).
- Development server: `npm run dev` (`vite --host 0.0.0.0 --port 3000`).
- Lint check: `npm run lint` (`eslint .`).
- Production bundle: `npm run build` (`vite build` -> outputs `/dist` with `vendor-three`, `vendor-firebase`, `vendor-react` chunks targeting `es2020`).
- Preview production build: `npm run preview`.

### 29.3 Hosting & Firestore Rules Deployment
- **Vercel (`vercel.json`)**: Serves `/dist` as a static SPA with fallback rewrite `/(.*) -> /index.html`, immutable cache headers for `/assets/(.*)`, `no-cache` for `/index.html`, and standard security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`). *(Production Vercel project settings: **`UNVERIFIED`**.)*
- **Firebase Rules (`firebase.json`)**: `firebase deploy --only firestore:rules` deploys `/firestore.rules`. *(Live deployed ruleset parity with local file: **`UNVERIFIED`**.)*

---

## 30. Known Limitations and Existing Bugs

Every item below was directly verified by cross-referencing source files and documentation.

### 30.1 Confirmed Bugs & Schema Mismatches
1. **`incapacitatedEnemies` Cap Mismatch (`32` client vs. `9` Firestore Rules — ACTIVE BUG)**:
   - `src/game/mechanics/flareGunConfig.js` line 182 and `src/services/cloudSaveService.js` permit up to `MAX_SAVED_INCAPACITATED_ENEMIES = 32`.
   - `/firestore.rules` lines 134–165 (`isValidEnemyList`) strictly enforce `enemies.size() <= 9` (with unrolled checks `enemies[0]`..`enemies[8]`).
   - **Impact**: If a player saves (or autosaves) while `>= 10` enemies are simultaneously incapacitated, client validation passes but Firestore rejects the write with `permission-denied`.
   - **Android Port Requirement**: Enforce a single shared cap (either align Firestore rules or cap client serialization to `<= 9` sorted by longest remaining time when targeting the existing ruleset).
2. **Pause -> Abilities Menu Omits `flare_ammo`**:
   - `src/components/game/AbilitiesContent.jsx` displays 12 cards (the 11 `INVENTORY_COLLECTIBLE_TYPES` + `resonance_keycard`) and omits `flare_ammo` (`Flare Ammo`), even though `flare_ammo` is an active collectible in `collectiblesConfig.js` and `sandboxConfig.js`.
3. **Touch Settings Persisted & Validated but Hidden in Web UI**:
   - `persistence.js`, `cloudSettingsService.js`, and `firestore.rules` store and validate `controls.touchControls`, `controls.touchLookSensitivity`, and `controls.touchHaptics`, while `deviceSupport.js` blocks touch devices on web and `SettingsView.jsx` no longer renders those controls. (This is actually **beneficial** for the Android port because the Firestore schema already supports touch settings natively!)

### 30.2 Verified Discrepancies Between `/README.md` and Actual Source Code
| Topic | Claimed in `README.md` | Actual Implemented Source Code |
| :--- | :--- | :--- |
| Level 1 Maze Size | `11 × 11` | `13 × 13` (`DEFAULT_BASE_MAZE_DIMENSION = 13` in `mazeConfig.js`) |
| Flare Gun Combat System | Completely omitted | Full weapon rig, ammo economy, 7-phase reload, swept ballistics, enemy incapacitation (`flareGunConfig.js`, `FirstPersonWeaponRig.js`) |
| Keybindings Count & Watcher's Eye | 13 keybinds; Watcher's Eye = `R` | 14 keybinds; `reloadFlare = 'r'`, `watchersEye = 'f'` (`threeConfig.js`) |
| Hazard Types in L1–5 | 5 hazard types | L1–3: `2` types; L4–6: `3` types (`HAZARD_TYPE_BUDGET_SCHEDULE`) |
| Enemy Count in L1–5 | 2–5 enemies | L1–3: `2–3` (1 archetype); L4–5: `3–4` (2 archetypes) (`ENEMY_PROGRESSION_SCHEDULE`) |
| Hiding Spot Specs | `12.5 m` eject sound, Pipe Crawlspace `0.62 m` eye height | Per-type eject sound `5.5–8.8 m`; Pipe Crawlspace `eyeHeight: 0.72 m` (`hidingConfig.js`) |

### 30.3 Legacy / Dead Code Remnants Present in Repository
- `src/game/mechanics/powerups.js` (`WALL_PASS`, `COIN_MAGNET`) and `src/game/mechanics/movement.js` (`attemptMove` 2D grid stepper) are remnants from an early 2D prototype. `MazeSceneEngine.js` still imports `resolveWallPassStep` and retains an unreachable `wallPassArmed` branch inside `stepMovement`. Do **not** port these dead 2D branches to Android.
- `src/game/three/MazeSceneEngine.js` is a ~5,000+ line monolithic runtime file; the Android port should decompose it into cleaner modular controllers while preserving exact tick order and math.

### 30.4 Platform Limitations on Web
- Desktop-only web gate (`TouchUnsupportedScreen.jsx`) prevents mobile browsers from playing the web build.
- Software WebGL fallback degrades frame cadence (`32–180ms`) on devices without hardware GPU acceleration.
- Browser autoplay policies require an explicit user gesture before `AudioContext` unlocks.

---

## 31. Dependencies and External Services

| Service / Package | Role in Web App | Required Env / External Account | Status |
| :--- | :--- | :--- | :--- |
| `three` (`^0.187.0`) | Complete 3D rendering, procedural meshes, lights, shadows, shaders | None (client-side) | Verified in `package.json` |
| `react` / `react-dom` (`^19.3.1`) | UI screens, HUD, modals, authoritative game state reducer | None (client-side) | Verified in `package.json` |
| `firebase` (`^13.4.0`) | Modular Auth (Email/Pass + Anonymous + `linkWithCredential`) & Firestore | 6 `VITE_FIREBASE_*` keys | Verified in `src/services/firebase.js` |
| Google Fonts CDN (`index.html`) | Loads `Space Grotesk`, `Inter`, `JetBrains Mono` | Public HTTPS CDN (graceful fallback to system fonts) | Verified in `index.html` |
| Web Audio API (Browser Native) | 100% procedural audio synthesis, reverb, 3D spatial panner, occlusion | None (browser native) | Verified in `HorrorAudioEngine.js` |
| Pointer Lock & Fullscreen APIs | Desktop FPS mouse capture & fullscreen toggle | None (browser native) | Verified in `viewportPointerCapture.js`, `fullscreenController.js` |
| Vibration API (`navigator.vibrate`) | Tactile haptics wrapper (`src/utils/haptics.js`) | None (browser native) | Verified in `haptics.js` |
| Vercel Hosting | Static SPA delivery (`vercel.json`) | External Vercel project | Config verified; live deployment **`UNVERIFIED`** |
| Firebase Project Console | Auth providers enabled & Firestore rules deployed | External Firebase project | Rules verified; live Console state **`UNVERIFIED`** |

---

## 32. Complete Feature Inventory

| Feature | Status | Source Evidence |
| :--- | :--- | :--- |
| Deterministic infinite-level maze generator (DFS + braiding, 13×13 -> 51×51) | **Implemented** | `mazeGenerator.js`, `mazeConfig.js`, `levelProgression.js` |
| Isolated per-subsystem deterministic PRNG (FNV-1a + Mulberry32) | **Implemented** | `rng.js`, `levelProgression.js` |
| Broken Start Elevator arrival & Emergency Extraction Elevator ascent | **Implemented** | `buildElevators.js`, `ElevatorExitSequence.js`, `ElevatorExtractionSequence.js` |
| Continuous 3D movement, sprint stamina, gravity, step-up, wall sliding, prop OBBs | **Implemented** | `MazeSceneEngine.js`, `gridCollision.js`, `propCollision.js` |
| First-Person & Third-Person (`character-follow` / `free-look`, 3 distances) camera | **Implemented** | `CameraRig.js`, `threeConfig.js`, `buildPlayer.js`, `PlayerAnimator.js` |
| Rechargeable Flashlight SpotLight with battery drain/recharge & flicker | **Implemented** | `MazeSceneEngine.js` |
| 3 Enemy Archetypes (Wraith, Phantom, Revenant), 7 AI states, 12 attack animations | **Implemented** | `enemyPlacement.js`, `EnemyAgent.js`, `EnemyManager.js`, `buildEnemy.js` |
| Flare Gun weapon rig, scarce ammo schedule, 7-phase reload, swept ballistics, enemy incapacitation | **Implemented** | `flareGunConfig.js`, `flareProjectilePhysics.js`, `buildFlareGun.js`, `FirstPersonWeaponRig.js` |
| 8 Industrial Hiding Spots + 8 dedicated animation/stealth controllers + denial/ejection | **Implemented** | `hidingConfig.js`, `HidingSpotManager.js`, `*HidingController.js` |
| 10 Environmental Hazards + Safe Visual Decoys + 9 repair/clearance controllers | **Implemented** | `hazardTypes.js`, `HazardManager.js`, `*Controller.js` |
| 12 Environmental Props + interactive push/carry/drop controller | **Implemented** | `environmentalPropPlacement.js`, `buildEnvironmentalProps.js`, `EnvironmentalFurnitureController.js` |
| 13 Collectibles (4 permanent + 4/8 optional + Flare Ammo) & 4 manual abilities | **Implemented** | `collectiblesConfig.js`, `CollectibleManager.js`, `collectiblePickup.js` |
| Resonance Keycards & locked Extraction Elevator progression | **Implemented** | `keycardPlacement.js`, `wayfinder.js`, `gameReducer.js` |
| Progressive Par Time, 7-component Score Breakdown, 0–3 Star Rating | **Implemented** | `scoring.js`, `VictoryModal.jsx`, `StarRating.jsx` |
| 6-Zone Gameplay HUD, 7-state Crosshair, Fog-of-War Minimap3D, Subtitles | **Implemented** | `MazeViewport3D.jsx`, `CenterCrosshair.jsx`, `Minimap3D.jsx`, `AudioSubtitlesOverlay.jsx` |
| 100% Procedural Web Audio Engine (5-bus mixer, reverb, 3D panner, wall occlusion, vocals) | **Implemented** | `HorrorAudioEngine.js`, `audioSynthesis.js`, `playerVocalSystem.js` |
| Tension Horror Director (4 presets: off/low/medium/high) | **Implemented** | `HorrorDirector.js`, `threeConfig.js` |
| Firebase Email/Pass Auth, Anonymous Guest Mode & `linkWithCredential` Upgrade | **Implemented** | `AuthContext.jsx`, `AuthModal.jsx`, `AccountStatusBar.jsx` |
| Cloud Saves (5 manual slots + 1 autosave) with deterministic maze reconstruction | **Implemented** | `cloudSaveService.js`, `autosaveController.js`, `cloudSaveRestoration.js`, `SaveLoadView.jsx` |
| Cloud Settings Sync v2 (debounced 700ms, UID-isolated, offline retries) | **Implemented** | `persistence.js`, `cloudSettingsService.js`, `useCloudSettingsSync.js`, `SettingsView.jsx` |
| Hidden Developer Sandbox (7-click gate, 5 categories, 2D Grid Editor, Diagnostics) | **Implemented** | `sandboxConfig.js`, `DeveloperSandboxView.jsx`, `ManualGridEditorModal.jsx`, `SandboxDiagnosticsModal.jsx` |
| Incapacitated enemy cloud save persistence (`> 9` enemies) | **Partially Implemented (Bug)** | Client allows `32`, `firestore.rules` blocks `> 9` (`isValidEnemyList`) |
| Pause -> Abilities Reference Menu | **Partially Implemented** | `AbilitiesContent.jsx` omits `flare_ammo` |
| Touch controls settings & haptics | **Partially Implemented (Dormant on Web)** | Persisted in v2 schema & `firestore.rules`, gated out on web by `TouchUnsupportedScreen.jsx` |
| 2D `WALL_PASS` / `COIN_MAGNET` powerups & grid stepper | **Legacy / Dead Code** | `powerups.js`, `movement.js` (unreachable branch in `MazeSceneEngine.js`) |
| Live Firebase Console config / Vercel prod / live frame screenshots | **`UNVERIFIED`** | External to repository / no headless browser in sandbox |

---

## 33. Android Porting Requirements (Expo React Native — JavaScript & JSX Only)

### 33.1 Strict Target Constraints (Mandatory)
The Android recreation of **THE ABYSS** MUST adhere to ALL of the following hard constraints:
- **Framework**: **Expo React Native** (managed Expo workflow).
- **Languages**: **JavaScript (`.js`) and JSX (`.jsx`) exclusively** — **NO TypeScript (`.ts`)**, **NO TSX (`.tsx`)**.
- **No Native Code / No Android Studio**: **NO Kotlin**, **NO Java native modules**, **NO Android Studio requirement**.
- **No WebView Wrapper**: **MUST NOT** embed the web game inside a `WebView`. All UI screens, HUD overlays, menus, modals, and controls must be genuine native React Native components (`View`, `Text`, `Pressable`, `ScrollView`, `Modal`, `StyleSheet`, `Animated`, `react-native-gesture-handler`), and the 3D world must render natively via **`expo-gl` + `three`**.
- **Expo Go Compatibility**: Design the app to run directly in **Expo Go** during development wherever technically supported, while explicitly documenting every Expo Go limitation and mitigation below.
- **Original Web App Untouched**: Do NOT modify the existing web game to accommodate the Android port.

### 33.2 Subsystem Reusability & Rewrite Matrix

#### A. Directly Reusable Pure JavaScript Modules (~100% Portable — Zero DOM Dependencies)
Copy and reuse conceptually/directly with minimal or zero changes (pure ES modules):
- **PRNG & Math**: `src/utils/rng.js`, `src/game/world/worldCoords.js`, `src/game/world/gridCollision.js`, `src/game/world/propCollision.js`.
- **Entire Procedural Generation Pipeline**: `mazeConfig.js`, `mazeGenerator.js`, `pathfinder.js`, `placementCoexistence.js`, `placementPreferences.js`, `enemyPlacement.js`, `hazardTypes.js`, `hazardPlacement.js`, `hidingSpotPlacement.js`, `collectiblePlacement.js`, `keycardPlacement.js`, `environmentalPropPlacement.js`.
- **Game Mechanics & Progression**: `levelProgression.js`, `collectiblesConfig.js`, `flareGunConfig.js`, `flareProjectilePhysics.js`, `hidingConfig.js`, `scoring.js`, `wayfinder.js`, `minimap.js`, `runTimer.js`, `gridBounds.js`.
- **Core State Machines**: `gameReducer.js`, `autosaveController.js`, `cloudSaveRestoration.js`, `elevatorLevelTransition.js`, `levelArrivalSequence.js`, `spawnSequenceStages.js`, `unsavedProgress.js`, `centerCrosshairState.js`, `subtitleQueue.js`, `victoryModalState.js`, `levelHudFormat.js`.
- **Sandbox Pure Logic**: `sandboxConfig.js`, `sandboxDiagnostics.js`, `sandboxSession.js`, `sandboxTopology.js`, `sandboxAccess.js`.

#### B. Modules Requiring Targeted Adaptation for React Native
| Web Module | Required React Native Adaptation |
| :--- | :--- |
| `src/utils/persistence.js` | Replace synchronous `window.localStorage` with `@react-native-async-storage/async-storage` (async hydration on app boot + in-memory cache mirror for synchronous reads during gameplay). |
| `src/services/firebase.js` | Use `firebase` JS SDK (`^13.x`) with `initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) })` from `firebase/auth` (so auth sessions persist across app restarts in Expo Go — standard web `getAuth()` loses sessions in RN). Replace `import.meta.env.VITE_*` with `process.env.EXPO_PUBLIC_FIREBASE_*`. |
| `src/hooks/useCloudSettingsSync.js` | Replace `window` `pagehide`/`visibilitychange`/`online` listeners with React Native `AppState` (`background`/`inactive`) and `@react-native-community/netinfo` (optional) or try/catch offline queue flush. |
| `src/utils/haptics.js` | Replace `navigator.vibrate` with **`expo-haptics`** (`impactAsync`, `notificationAsync`, `selectionAsync`), honoring `settings.controls.touchHaptics`. |
| `src/game/three/MazeSceneEngine.js` & Three.js builders | Mount Three.js inside **`<GLView onContextCreate={...} />`** (`expo-gl`). Construct `new THREE.WebGLRenderer({ gl, canvas: { width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, style: {}, addEventListener: () => {}, removeEventListener: () => {}, clientHeight: gl.drawingBufferHeight }, antialias })` (or lightweight `expo-three` `Renderer`), call `gl.endFrameEXP()` at the end of every frame, and decompose the monolithic engine cleanly. |

#### C. Subsystems Requiring Full Native Rewrite (Critical Architectural Replacements)
1. **Procedural Surface Textures (`mazeSurfaceTextures.js` & `playerTextures.js`) — NO `HTMLCanvasElement` IN REACT NATIVE**:
   - **Problem**: Web uses `document.createElement('canvas')` + `CanvasRenderingContext2D` + `THREE.CanvasTexture`. React Native / Expo Go has **no DOM Canvas2D API**.
   - **Native JS Replacement (Zero Native Modules, 100% Expo Go Compatible)**:
     - Replace `CanvasTexture` with **`THREE.DataTexture`** generated purely in JS using `Uint8Array` RGBA pixel buffers (deterministic procedural value/Perlin noise, concrete panel seams, grout lines, rust streaks, tile grids, clothing fabrics — fast, runs once at boot and cached in `sharedResources.js`), **OR** bundle pre-baked small compressed PNG textures loaded via `expo-asset` + `expo-three` `loadTextureAsync`.
     - Keep `shaftDepthShader.js` (`onBeforeCompile` GLSL) — OpenGL ES 3.0 / GLSL ES works in `expo-gl`, ensuring explicit `precision highp float;` headers and testing `onBeforeCompile` shader compilation on Android Adreno/Mali GPUs.
2. **100% Procedural Web Audio Engine (`HorrorAudioEngine.js`, `audioSynthesis.js`, `playerVocalSystem.js`) — HIGHEST COMPATIBILITY RISK**:
   - **Problem**: React Native / **Expo Go does NOT include the browser Web Audio API** (`AudioContext`, `OscillatorNode`, `BiquadFilterNode`, `PannerNode`, `DynamicsCompressorNode`). Native audio DSP libraries like `react-native-audio-api` require custom native C++ builds (Expo Dev Client / Prebuild) and **do NOT work in Expo Go**.
   - **Expo Go-Compatible Native Solution (Zero Native Modules)**:
     - Pre-render/export the procedural sound bank from the web synthesis algorithms into lightweight `.ogg` / `.mp3` / `.wav` assets bundled in `assets/audio/` (ambience loops, chase music stems, concrete footsteps, flare fire, 5 reload mechanical foley clips, 10 hazard triggers/loops, 8 hiding spot enter/exit/eject clips, 3 enemy vocalization/chase/attack sets, player breathing/panting/hurt, UI/keycard chimes, elevator descent/ascent).
     - Play and mix them using **`expo-audio`** (or `expo-av` on older Expo SDKs) with a JS `AudioMixerEngine` implementing:
       - 4 software volume buses (`master`, `ambience`, `effects`, `music`, `muted`)
       - Real-time distance attenuation & **2D ray wall occlusion** (`0.45m` grid raymarch -> `max(0.08, 0.45^n)` gain scaling; note: real-time low-pass filtering per voice is unavailable in `expo-audio`, so approximate wall-muffled enemy/hazard sounds using gain attenuation + optional pre-filtered muffled variants for occluded states)
       - Voice concurrency cap (`ENEMY_AUDIO_LIMITS`) and audio-synchronized subtitles (`AudioSubtitlesOverlay`).
     - *(Optional Post-Expo-Go Upgrade)*: If later moving to an EAS Development Build, `react-native-audio-api` can restore live Web Audio synthesis, but Expo Go development MUST use the pre-rendered asset + `expo-audio` mixer path.
3. **2D Fog-of-War Minimap (`Minimap3D.jsx`) — NO HTML `<canvas>`**:
   - Replace HTML `<canvas>` with **`react-native-svg`** (`<Svg>`, `<Rect>`, `<Circle>`, `<Polygon>`, `<Path>` — **included in Expo Go!**) rendering explored maze cells (batched into a single `<Path d="..." />` string for 60fps performance), start/exit markers, keycards, wayfinder path dots, player directional arrow, and Watcher's Eye enemy blips.
4. **All UI Screens, Modals & 6-Zone HUD**:
   - Rewrite all CSS/HTML components into native React Native JSX using `StyleSheet.create`, `SafeAreaView` (`react-native-safe-area-context`), `expo-screen-orientation` (locked to **Landscape** during gameplay via `OrientationLock.LANDSCAPE`), and Lumen Vault exact hex color tokens (`#0C121C`, `#182334`, `#1F2D40`, `#F59E0B`, `#10B981`, `#38BDF8`, `#F43F5E`).
   - Load `Space Grotesk`, `Inter`, and `JetBrains Mono` via **`expo-font`** (`@expo-google-fonts/space-grotesk`, `@expo-google-fonts/inter`, `@expo-google-fonts/jetbrains-mono`).
   - Remove `TouchUnsupportedScreen.jsx` gate completely — touch is the primary input method on Android!

### 33.3 Native Android Multi-Touch Control Scheme & Landscape HUD Layout
Replace desktop WASD + Pointer Lock + LMB/RMB + 14 keys with an ergonomic landscape dual-thumb touch layout built on **`react-native-gesture-handler`** (supports simultaneous multi-touch pointers):

```text
+---------------------------------------------------------------------------------------------------+
| [TOP-LEFT: Vitals Compact Bar]      [TOP-CENTER: Notices / Incap Timers]    [TOP-RIGHT: System]   |
| LVL 1 · SCORE 0 · KEYS 0/2          [WRAITH INCAPACITATED 1:18]             [CAM FP/TP] [V] [||]  |
| HP [=====] STM [====] BAT [====]    [Active Effect Badges]                  [Autosave Dot]        |
|                                                                                                   |
| [LEFT-TOP: Minimap SVG 120x96]               .  (Center Crosshair)          [RIGHT-MID: Action]   |
| [Wayfinder Banner]                       [Context Hint]                     [LIGHT] [ADS]         |
|                                                                             [RELOAD R]            |
|  [LEFT THUMB ZONE: Floating/Fixed]                               [RIGHT THUMB ZONE: Look Drag]    |
|  +---------------------------+                                   +-----------------------------+  |
|  |   Virtual Analog Stick    |   [Abilities Bar: Q | T | F | E]  | Drag anywhere right half    |  |
|  |   (Push outer ring=Sprint)|   [H: Wayfinder]                  | to pan camera yaw/pitch     |  |
|  +---------------------------+                                   |  [FIRE / INTERACT] [EXIT]   |  |
|  [SPRINT LOCK TOGGLE]            [Subtitles Overlay]             |  [1 HANDS | 2 FLARE 3/3]    |  |
+---------------------------------------------------------------------------------------------------+
```
- **Left Half (Movement)**: Virtual analog joystick (`react-native-gesture-handler` `Pan` gesture) controlling normalized forward/strafe vectors; pushing past `85%` outer radius (or toggling dedicated Sprint button) activates sprint (`9.0 m/s`).
- **Right Half (Camera Look)**: Independent `Pan` gesture driving yaw/pitch scaled by `settings.controls.touchLookSensitivity` (`0.5..5.0`, default `1.8`, already stored in Firestore schema v2!) and `invertY`.
- **Dedicated Ergonomic Action Buttons**:
  - **Primary Action (`FIRE` when Flare Gun equipped / `INTERACT` when aiming at hiding spot, hazard repair, prop, or extraction button)**
  - **Secondary Action (`ADS` hold/toggle when Flare Gun equipped / `EXIT COVER` while hiding / `DROP` while carrying prop)**
  - **Reload (`R`)** button (highlights amber when `chamberLoaded === false && flareAmmo > 0`)
  - **Weapon Slot Toggle (`Hands` <-> `Flare X/3`)**
  - **Flashlight Toggle (`L`)**, **Camera Mode Toggle (`FP/TP`)**, **TP Distance Cycle (`V`)**, **Wayfinder Pulse (`H`)**, **Pause (`||`)**
  - **4 Tactical Ability Buttons** (`Veil`, `Time`, `Eye`, `Pulse`) showing stack counts and cooldowns.
- **Settings UI Exposure**: Re-enable the 3 touch settings already present in Firestore v2 schema (`touchControls`, `touchLookSensitivity`, `touchHaptics`) in Android `SettingsView.jsx`, while hiding desktop-only keyboard rebinding rows unless a hardware keyboard is connected.

### 33.4 Expo Go Compatibility & Technical Risk Matrix
| Risk Area | Expo Go Impact | Severity | Concrete Mitigation |
| :--- | :--- | :--- | :--- |
| **Web Audio API missing in RN** | `AudioContext` / `OscillatorNode` / `PannerNode` throw `ReferenceError` in Expo Go | **CRITICAL** | Pre-render procedural web audio cues into bundled `.mp3`/`.ogg` assets + software 5-bus mixer using `expo-audio` with JS 2D wall-occlusion gain attenuation. |
| **No `HTMLCanvasElement` / `CanvasTexture`** | `mazeSurfaceTextures.js` & `playerTextures.js` crash on `document.createElement('canvas')` | **HIGH** | Generate `THREE.DataTexture` RGBA `Uint8Array` buffers in pure JS (or load bundled PNG textures via `expo-asset` + `expo-three`). |
| **`expo-gl` Shadow Maps & `RoomEnvironment` PMREM** | `PCFShadowMap` + `PMREMGenerator` + `onBeforeCompile` can drop FPS or fail shader compilation on mid-range Android Mali/Adreno GPUs | **HIGH** | Default Android graphics preset to `balanced` (`pixelRatioCap = 1.0–1.5`, shadow map `512` or off on Performance), reduce dynamic ceiling light pool to `2–3` active lights, replace `RoomEnvironment` PMREM with lightweight `HemisphereLight` + `AmbientLight` if GPU fails `EXT_color_buffer_float`, and validate `shaftDepthShader` GLSL ES precision. |
| **`three` version compatibility with `expo-gl`** | Newer Three.js (`0.187+`) occasionally assumes browser DOM APIs (`window`, `document`, `Image`, `HTMLCanvasElement`) | **MEDIUM** | Pin a tested `three` version compatible with `expo-gl` / `expo-three`, provide minimal canvas shim object to `WebGLRenderer`, and call `gl.endFrameEXP()` per frame. |
| **Firebase Auth session persistence** | Standard `getAuth()` does not persist login across restarts in RN | **MEDIUM** | Use `initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) })` with `@react-native-async-storage/async-storage`. |
| **Firestore `incapacitatedEnemies` limit mismatch** | Existing `firestore.rules` rejects `> 9` enemies even though client constant is `32` | **MEDIUM** | Cap serialized `incapacitatedEnemies` to `9` (longest remaining timers) unless `firestore.rules` is updated simultaneously. |
| **Large 51×51 maze memory & build stutter** | Procedural 3D mesh generation (~1.3s desktop) may take 2–4s on budget Android CPUs | **MEDIUM** | Keep `ElevatorTransitionOverlay` visible during chunked async build (`setTimeout` yielding between chunk rows) and aggressively dispose previous level geometries/textures via `sharedResources.js`. |
| **Touch multi-gesture interference** | Simultaneous left-thumb move + right-thumb look + fire press can conflict under basic RN `PanResponder` | **MEDIUM** | Use `react-native-gesture-handler` (`Gesture.Simultaneous`) with strict left/right hit-slop zones and `GestureHandlerRootView`. |
| **Expo Go SDK package support** | Only Expo SDK bundled native modules run in Expo Go | **LOW** | Restrict native dependencies strictly to Expo Go-supported packages: `expo-gl`, `expo-asset`, `expo-audio`, `expo-font`, `expo-haptics`, `expo-screen-orientation`, `react-native-gesture-handler`, `react-native-svg`, `react-native-safe-area-context`, `@react-native-async-storage/async-storage`. |

---

## 34. Android Feature Parity Checklist

| Original web feature | Actual web implementation | Android implementation requirement | Expected Android behavior | Platform-specific differences | Verification method | Completion status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Deterministic infinite maze generation | DFS + braiding (`13×13`..`51×51`), FNV-1a + Mulberry32 (`mazeGenerator.js`, `levelProgression.js`) | Reuse pure JS modules verbatim in Android codebase | Identical maze grid, start/exit, and entity coordinates for any `(baseSeed, level)` | None (bit-for-bit identical in JS) | Unit test comparing generated grid & entity coords for L1, L6, L12, L25, L88 | **Not Started** |
| 3D Maze & Architectural Rendering | Three.js `WebGLRenderer`, spatial chunking (`9×9`), fog culling (`48–68m`), procedural `CanvasTexture`, `shaftDepthShader` | `expo-gl` `<GLView>` + Three.js + `DataTexture` (or bundled PNGs) + chunked async build | Smooth 30–60fps dark subterranean corridors with ceiling lights, shafts, vents, conduits, deterioration | No `HTMLCanvasElement`; replace `CanvasTexture` with `DataTexture`/assets; tune light/shadow budget for mobile GPUs | On-device Expo Go FPS & visual audit across L1 (`13×13`) and L25 (`33×33`) | **Not Started** |
| Player Movement, Sprint, Stamina & Collision | `5.5` walk / `9.0` sprint, `0.75m` radius, `0.38m` step-up, `24.0 m/s²` gravity, wall sliding + prop OBBs | Reuse `gridCollision.js` + `propCollision.js` driven by left virtual analog stick | Fluid wall-sliding movement, sprint drain (`32/s`), regen (`42/s` after `0.7s`), exhaustion clear at `>=35` | Analog stick vector replaces digital WASD; outer ring or toggle triggers sprint | Playtest movement, corner sliding, step-up, exhaustion & recovery | **Not Started** |
| First-Person & Third-Person Camera | `CameraRig.js`: FP (`1.62m`), TP (`character-follow`/`free-look`, `2.4/4.2/6.2m`), spring-arm wall pull-in, aspect-aware FOV | Port `CameraRig.js` driven by right-half touch drag (`touchLookSensitivity`), HUD toggle buttons for FP/TP and distance | Smooth look panning, zero wall clipping in TP, ADS zoom, hiding eye-height transitions | Touch drag replaces Pointer Lock; dedicated HUD buttons replace `C` and `V` keys | Test FP/TP switch, all 3 distances, wall pull-in, invertY, FOV `55°–85°` | **Not Started** |
| Flashlight System | SpotLight (`11.5`, `48m`, `0.31π`), battery `100` (`-4/s` on, `+12/s` off), low-battery flicker | Three.js `SpotLight` attached to camera/player rig + dedicated HUD flashlight toggle | Identical drain/recharge cadence, flicker `<20%`, stealth exposure penalty when on | Touch button replaces `L` key | Measure 25s drain, 8.3s recharge, flicker, and hiding leak penalty | **Not Started** |
| 3 Enemy Archetypes & 7-State AI | Wraith, Phantom, Revenant exact stats, level scaling, 7 FSM states, 12 attack anims, 5-layer start safety exclusion | Reuse `enemyPlacement.js`, `EnemyAgent.js`, `EnemyManager.js`, procedural 3D enemy rigs | Identical spawn safety, patrol routes, vision/hearing detection, chase, 12 attacks, Warding Charm block | Cap enemy dynamic point lights to `0–1` on mobile `performance`/`balanced` presets | Verify start-corridor safety, chase/LOS loss, attack damage (`25/20/40`), L11 Revenant intro | **Not Started** |
| Flare Gun Combat, Reload & Ballistics | `3` start/max ammo, `+2` scarce pickups, single-shot breech, 7-phase `1.65s` reload (`t=0.70` commit), swept ballistics, scaled incapacitation (`90s..12s`) | Port `flareGunConfig.js`, `flareProjectilePhysics.js`, `FirstPersonWeaponRig.js`, `buildFlareGun.js` + touch `FIRE`, `ADS`, `RELOAD`, slot switcher | Identical break-action reload animation, commit/cancel semantics, projectile arc, burning light, HUD countdown & wake alert | Touch `FIRE`/`ADS`/`RELOAD` buttons replace LMB/RMB/`R`/`1`/`2` | Test hip-fire, ADS, reload cancel before/after `0.70`, hit on all 3 archetypes & countdown | **Not Started** |
| 8 Hiding Spots & Stealth Rules | 8 types (`4` selected/level, `>=2`/type), exposure timers (`18–26s`), denial in enemy LOS, close discovery, forced ejection | Port `hidingConfig.js`, `HidingSpotManager.js`, all 8 controllers + contextual `INTERACT`/`EXIT COVER` touch buttons | Smooth enter/exit animations, locked camera arcs, exposure bar, flashlight leak, LOS denial banner, loud ejection | Contextual touch buttons replace LMB/RMB | Test all 8 hiding spots in Sandbox mode for entry, camera arc, denial, warning, forced eject | **Not Started** |
| 10 Environmental Hazards & Safe Decoys | 10 hazard types, level type/instance scaling, safe visual decoys, 9 interactive repair/clearance controllers | Port `hazardTypes.js`, `hazardPlacement.js`, `HazardManager.js`, all 9 controllers | Telegraphs, collapses, damage, aftermath blocking rubble, interactive hold/tap clear/repair | Touch `INTERACT` button replaces LMB interaction | Test all 10 hazards + decoys in Sandbox mode for trigger, damage, aftermath, repair | **Not Started** |
| 13 Collectibles & 4 Manual Abilities | 4 permanent + 4/8 optional + Flare Ammo, swept pickup, full-resource blocking, 4 manual abilities (`Q/T/F/E`) | Port `collectiblesConfig.js`, `CollectibleManager.js`, `collectiblePickup.js` + bottom-center touch ability bar | Identical durations (`4s/5s/6s/2s`), radii (`8/10/6` tiles), Spectral Compass pull, Warding Charm stacks | Tappable ability buttons replace `Q/T/F/E` keys; include `flare_ammo` in Abilities screen | Collect & trigger all 13 items; verify full HP/battery/ammo blocks | **Not Started** |
| Keycards, Arrival & Extraction Sequences | Broken Start Elevator arrival, locked Extraction Elevator until all keycards collected, extraction ascent, seamless next level | Port `ElevatorExitSequence.js`, `ElevatorExtractionSequence.js`, `StartTransitionOverlay.jsx`, `ElevatorTransitionOverlay.jsx` in RN Animated | Identical 4-stage start descent, locked/unlocked beacon flip, extraction ascent, bi-parting doors transition | Native RN `Animated` overlays replace CSS keyframes | Complete full Level 1 -> Level 2 loop verifying keycards, lock, extraction & transition | **Not Started** |
| Scoring, Par Time & 0–3 Star Rating | Exact progressive Par Time, 7-line score breakdown, 0–3 star thresholds (`0.72/0.42/0.14`), `VictoryModal` | Reuse `scoring.js` verbatim; rebuild `VictoryModal` & `StarRating` in RN JSX | Identical score, breakdown, badges (`Under Par`, `No Damage`), stars & cumulative carry-over | Native scrollable modal layout for phone landscape screens | Cross-check score breakdown output against web formulas for identical run inputs | **Not Started** |
| 6-Zone Gameplay HUD, Crosshair, Minimap & Subtitles | Vitals, abilities, notices, incap timers, 7-state crosshair, `154×124` fog-of-war minimap, 6-line subtitles | Native RN HUD overlay + `react-native-svg` batched `<Path>` minimap + `AudioSubtitlesOverlay` | Full visibility of vitals, warnings, crosshair states, fog-of-war exploration, wayfinder dots, Watcher's Eye blips, subtitles | Compact landscape HUD scaled for phone safe areas; SVG replaces HTML Canvas | Verify all 6 zones, 7 crosshair states, minimap exploration & subtitles on 16:9 and 20:9 phones | **Not Started** |
| Procedural Audio, Spatialization & Wall Occlusion | 100% Web Audio API synth, 5-bus mixer, reverb, 3D Panner, `0.45m` ray wall occlusion, player vocals, menu ambience | Pre-rendered audio asset bank + `expo-audio` 5-bus software mixer + JS `0.45m` ray wall-occlusion gain attenuation | Matching ambience, footsteps, reload foley, enemy spatial cues, hazard SFX, vocals, synchronized subtitles | Pre-rendered assets + `expo-audio` replace real-time Web Audio DSP for Expo Go compatibility; gain attenuation approximates LP wall filter | Audit volume sliders, mute, wall occlusion behind walls, enemy voice caps & subtitles | **Not Started** |
| Firebase Auth & Guest Upgrade | Email/Pass, Anonymous Guest (`signInAnonymously`), in-place upgrade (`linkWithCredential`), `AuthModal`, `AccountStatusBar` | `firebase` JS SDK with `getReactNativePersistence(AsyncStorage)` + native RN `AuthModal` | Sign-up, sign-in, guest play, seamless guest-to-email upgrade preserving exact UID & saves | `EXPO_PUBLIC_FIREBASE_*` env vars & AsyncStorage persistence | Test sign-up, restart persistence, guest creation, upgrade & cross-device login | **Not Started** |
| Cloud Saves (5 Manual + 1 Autosave) | `players/{uid}/saves/{autosave\|slot_1..5}`, `schemaVersion: 1`, `64 KiB` cap, deterministic restoration | Reuse `cloudSaveService.js`, `autosaveController.js`, `cloudSaveRestoration.js` (cap `incapacitatedEnemies <= 9` to match rules) | Save, rename, overwrite, delete, autosave, and cross-platform load between Web and Android! | Cap `incapacitatedEnemies` at `9` unless `firestore.rules` updated | Save on Web -> load on Android (and vice versa) verifying exact maze, position, inventory, score | **Not Started** |
| Cloud Settings Sync v2 & Local Persistence | `players/{uid}/settings/preferences` (`schemaVersion: 2`), `700ms` debounce, UID isolation, offline retries | Reuse `persistence.js` + `cloudSettingsService.js` backed by `AsyncStorage` + `AppState` flush | Settings persist offline, sync across devices, expose `touchLookSensitivity`, `touchControls`, `touchHaptics` | Expose touch settings in Android Settings UI; hide desktop keybinds unless external keyboard | Toggle settings, kill app, relaunch offline & online, verify Firestore sync without UID bleed | **Not Started** |
| Developer Sandbox & Diagnostics | 7-click title gate + passcode, 5 entity tabs, custom quantities, 9 preferences, 2D Grid Editor, Diagnostics | Port `sandboxConfig.js`, `sandboxDiagnostics.js`, `sandboxSession.js` + native RN configurator & grid editor | Full QA testing of any enemy/hazard/hiding/collectible/prop combination, blocked from cloud saving | Touch-scrollable tabs & tap-to-paint grid editor | Unlock via 7 taps, place custom entities, launch test maze, inspect Diagnostics | **Not Started** |
| Error Recovery, Haptics & Accessibility | `RootErrorBoundary`, `highContrast`, `reducedMotion`, `subtitles`, `haptics.js` | RN ErrorBoundary, `expo-haptics`, high-contrast theme/3D outlines, reduced motion mode | Graceful crash recovery without losing saves; crisp haptic pulses on damage/fire/pickup/collapse | `expo-haptics` replaces `navigator.vibrate`; remove `TouchUnsupportedScreen` | Trigger test error boundary, verify high-contrast toggle, reduced motion & haptics | **Not Started** |

---

## 35. Important Implementation Details and Source File References

### 35.1 Critical Non-Obvious Implementation Details
1. **Cross-Platform Save Interoperability**: Because the save payload stores `{ baseSeed, seed, currentLevel, objectivesEnabled }` and deterministically regenerates the entire maze + entity IDs via pure JS FNV-1a/Mulberry32 streams, **saves created on Web can be loaded natively on Android (and vice versa)** as long as the Android port keeps the exact PRNG, maze generator, placement order, and Firestore schema v1/v2 intact.
2. **Never Share PRNG Streams Across Subsystems**: `levelProgression.js` deliberately instantiates separate `createRng(...)` streams for maze terrain, hazard selection, hazard placement, collectible selection, collectible allocation, flare ammo spawns, hiding spots, and enemies. Merging any two streams will break deterministic seed reproducibility and cloud save restoration.
3. **Reload Commit Boundary (`t = 0.70`)**: Both `FirstPersonWeaponRig.js` and `PlayerAnimator.js` read `evaluateFlareReloadTimeline(t, out)`. `chamberLoaded` commits strictly at `FLARE_RELOAD_COMMIT_PROGRESS = 0.70`. Sprinting, hiding, or holstering before `0.70` cancels the reload and leaves the chamber empty; canceling at `>= 0.70` preserves the loaded shell.
4. **Enemy Start-Corridor Immunity (`buildStartSafetyExclusionZones`)**: Never spawn enemies within Manhattan distance `<= 2`, anywhere down the straight opening corridor from `maze.start`, or on any cell with 2D Bresenham LOS from `maze.start`. This prevents unfair instant aggro while the player is exiting the Broken Start Elevator.
5. **High-Frequency Telemetry Must Bypass React State**: Stamina, flashlight battery, and hiding exposure update every frame (`60Hz`). Calling `setState` every frame on React Native will saturate the JS thread; update animated shared values (`Animated.Value` / refs) directly and only notify React state on threshold crossings or discrete gameplay events.
6. **Firebase Firestore Spark-Plan Rules**: Never introduce `onSnapshot` listeners or large maze-grid blobs. Always preserve `createdAt` when updating `players/{uid}/settings/preferences` (`firestore.rules` rejects updates that alter or omit `createdAt`), and enforce `incapacitatedEnemies.length <= 9` unless `firestore.rules` is updated concurrently.
7. **Landscape Orientation & Safe Areas**: Lock gameplay strictly to landscape (`expo-screen-orientation`) and pad all 6 HUD zones inside `SafeAreaInsets` so camera notches and gesture bars never obscure vitals, minimap, or fire/interact buttons.

### 35.2 Master Subsystem-to-Source Quick Reference
| Subsystem | Primary Authoritative Source Files |
| :--- | :--- |
| App Boot & Flow | `src/main.jsx`, `src/App.jsx`, `src/game/engine/gameReducer.js` |
| Deterministic PRNG & Progression | `src/utils/rng.js`, `src/game/generation/mazeConfig.js`, `src/game/mechanics/levelProgression.js` |
| Maze & Entity Generation | `src/game/generation/mazeGenerator.js`, `pathfinder.js`, `placementCoexistence.js`, `placementPreferences.js`, `enemyPlacement.js`, `hazardPlacement.js`, `hidingSpotPlacement.js`, `collectiblePlacement.js`, `keycardPlacement.js`, `environmentalPropPlacement.js` |
| 3D Core Engine & Camera | `src/game/three/MazeSceneEngine.js`, `CameraRig.js`, `threeConfig.js`, `spatialChunking.js`, `geometryOptimization.js`, `sharedResources.js` |
| World & Collision | `src/game/world/worldCoords.js`, `gridCollision.js`, `propCollision.js` |
| Enemies & Combat | `src/game/three/EnemyManager.js`, `EnemyAgent.js`, `buildEnemy.js`, `src/game/mechanics/flareGunConfig.js`, `flareProjectilePhysics.js`, `src/game/three/FirstPersonWeaponRig.js`, `buildFlareGun.js` |
| Hiding & Hazards | `src/game/mechanics/hidingConfig.js`, `src/game/three/HidingSpotManager.js`, `HidingSpotAgent.js`, `src/game/generation/hazardTypes.js`, `src/game/three/HazardManager.js`, `HazardAgent.js` |
| Collectibles, Scoring & Objectives | `src/game/mechanics/collectiblesConfig.js`, `scoring.js`, `wayfinder.js`, `minimap.js`, `runTimer.js`, `src/game/three/CollectibleManager.js`, `collectiblePickup.js` |
| Audio & Horror Director | `src/game/three/HorrorAudioEngine.js`, `audioSynthesis.js`, `playerVocalSystem.js`, `HorrorDirector.js`, `StartScreenAmbienceController.js`, `PauseMenuAmbienceController.js` |
| Shaders, Lighting & Textures | `src/game/three/shaftDepthShader.js`, `mazeSurfaceTextures.js`, `buildCeilingLights.js`, `buildEnvironment.js`, `undergroundBackdrop.js`, `highContrastOutlines.js` |
| UI, HUD & Design Tokens | `src/styles/tokens.css`, `maze.css`, `components.css`, `src/components/game/MazeViewport3D.jsx`, `Minimap3D.jsx`, `CenterCrosshair.jsx`, `StartScreen.jsx`, `PauseScreen.jsx`, `VictoryModal.jsx`, `StartTransitionOverlay.jsx`, `ElevatorTransitionOverlay.jsx` |
| Auth, Cloud Saves & Settings | `src/services/firebase.js`, `cloudSaveService.js`, `cloudSettingsService.js`, `src/context/AuthContext.jsx`, `src/hooks/useCloudSettingsSync.js`, `src/utils/persistence.js`, `src/game/engine/autosaveController.js`, `cloudSaveRestoration.js`, `/firestore.rules` |
| Developer Sandbox | `src/game/sandbox/sandboxConfig.js`, `sandboxAccess.js`, `sandboxDiagnostics.js`, `sandboxSession.js`, `src/components/sandbox/DeveloperSandboxView.jsx`, `ManualGridEditorModal.jsx`, `SandboxDiagnosticsModal.jsx` |
