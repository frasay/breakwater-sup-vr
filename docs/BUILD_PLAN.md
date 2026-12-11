# Breakwater SUP VR — Build Plan

## 1. Vision & Core Experience

You stand on a stand-up paddleboard (SUP) on the ocean:
1. **The Paddle-Out (Part 2):** Launch in the sheltered channel beside a long rocky breakwater. Alternate strokes left and right with both Touch controllers to paddle out past the rocks, riding the mild channel current while swell surges along the boulders.
2. **The Point Break & Wave Ride (Part 1):** Reach the tip of the breakwater where clean ocean swell wraps around the point and peels smoothly along a reef line. Time a set, sprint-paddle to match wave speed, drop down the concave face, and carve turns by dipping/angling your paddle blade in the water and leaning your body/headset into the rail.

Starting with **Part 1 (wave + riding + Quest 2 APK)** lets us nail the hardest and most rewarding mechanics—wave feel, paddle-in-water steering, and VR comfort—before expanding the coastal world around it in **Part 2**.

---

## 2. Engine & Target Platform Choice

### Recommended Stack: **Godot 4.6 + OpenXR + Godot OpenXR Vendors Plugin**

| Requirement | Why Godot 4.6 Fits |
|---|---|
| **Quest 2 Sideloading (`.apk`)** | Native `arm64-v8a` OpenXR APK export via Gradle + Android SDK; installs cleanly via SideQuest, MQDH, or `adb install`. |
| **Zero Licensing / Headless CI Builds** | 100% open-source (MIT) and compiles APKs headlessly on Linux & GitHub Actions so every milestone can produce a downloadable `.apk`. |
| **Synced Wave Math + Shaders** | Clean GDScript + `.gdshader` architecture makes it straightforward to mirror the exact same analytical wave function on CPU (physics) and GPU (ocean mesh). |
| **Quest 2 Performance Budget (72 Hz)** | Mobile renderer + fixed foveated rendering + lightweight procedural geometry keep frame times well under 13.8 ms on Snapdragon XR2 Gen 1. |
| **Desktop Dev Fallback** | Same scenes run on desktop with a keyboard/mouse debug rig when iterating outside VR. |

*(Alternative considered: WebXR via Three.js runs in Quest Browser over HTTPS without sideloading, or Unity OpenXR requires a local Unity Editor license. Godot 4.6 gives us true offline sideloaded native VR performance with fully scriptable builds.)*

---

## 3. Core Technical Design

### 3.1 Peeling Point-Break Wave Simulation (CPU + GPU Synced)

Standard open-ocean Gerstner waves roll evenly and don't create a surfable peeling pocket. Instead, we combine:
- **Background Swell:** 2–3 gentle directional Gerstner swell layers for living water motion everywhere.
- **Parametric Point-Break Wave Train:** Sets of 3–5 waves separated by lulls traveling toward the point at an oblique angle:
  - **Shoaling Profile:** As each wave crest crosses the angled underwater reef contour past the breakwater tip, wave height amplifies and the front face steepens into a clean concave wall.
  - **Peel Point & Pocket:** A breaking lip travels laterally along the crest (`peel_speed` vs. `wave_speed`), creating a distinct **whitewater foam zone** behind the peel point and a **clean, glassy open face** ahead of it.
  - **Exact CPU/GPU Parity:** `WaveField.gd` exposes `sample(world_xz, time) -> {height, normal, velocity, face_steepness, foam_factor}` using the exact same parameters and math passed as uniforms to `ocean.gdshader`. That guarantees the board, paddle blade, and visual water surface always agree.

### 3.2 Two-Handed SUP Paddle Controls (Quest 2 Touch Controllers)

- **Virtual Paddle Rig:** The paddle shaft spans between your two hand controllers:
  - Upper hand grips the T-handle; lower hand slides/grips the shaft.
  - Naturally supports switching paddle sides (left ↔ right) simply by swinging the paddle across your body—no button press required.
  - Optional trigger/grip lock or auto-hold mode so your fingers don't fatigue during long sessions.
- **Blade Hydrodynamics:**
  - Every physics tick, we sample the blade tip position and velocity relative to the local water velocity (`WaveField.sample`).
  - **Forward / Catch Stroke:** Pulling an immersed blade backward relative to the board generates forward thrust and realistic side-offset yaw torque.
  - **Wave Steering (Rudder / Brace / Draw):** Dragging or angling the blade on the inside or outside rail applies lateral lift + drag behind or ahead of the center of mass—letting you pivot into bottom turns, draw back up into the pocket, or stall speed.
  - **Haptic Feedback:** Continuous subtle Quest controller vibration scaled by blade immersion depth and water drag force, plus splashes/spray particles on stroke entry and exit.

### 3.3 Headset Lean for Balance & Rail Carving

- **Stance Calibration:** Press a button (or auto-calibrate on launch) while standing naturally on the board to capture neutral head position `(x0, z0)` and standing height.
- **Lateral Lean (Rail Edge):** Horizontal head offset left/right relative to board center shifts rail engagement:
  - Leaning into the wave face engages the inside rail to hold a high line or carve up the face.
  - Leaning away drops down the face into a bottom turn.
  - Blends additively with paddle rudder force (with tunable sensitivity and an optional paddle-only toggle for seated/stationary players).
- **Fore-Aft Lean (Trim & Stall):**
  - Leaning forward weights the nose to catch waves earlier and accelerate down the line (leaning too far on a steep drop risks pearling/nosediving).
  - Leaning back weights the tail to slow down, keep the nose clear on steep drops, and carve tighter pivots.
- **Forgiving Balance Model:** A dynamic stability meter reacts smoothly to chop, over-leaning, and whitewater hits—giving clear visual/audio/haptic warning before a wipeout so riding feels physical yet approachable.

### 3.4 VR Comfort & Motion-Sickness Safeguards

Surfing involves steep wave slopes, which can cause nausea if handled naively in VR:
- **Horizon-Locked Camera Rig (Default):** The SUP board pitches and rolls visibly beneath your feet to match the wave slope, while the player's `XROrigin3D` stays **level to the world horizon** (tracking board position, elevation, and smooth yaw only).
- **Optional Comfort Settings:** Toggleable subtle board-tilt coupling (0%–35%), optional dynamic peripheral vignette during fast turns, and instant recenter.
- **Stable Visual Anchors:** High-contrast deck pad under your feet, clear ocean horizon, and distant rocky headland/breakwater landmarks.
- **Locked 72 Hz Performance:** Dynamic LOD ocean mesh centered around the player, mobile-friendly unlit/simple-PBR stylized coastal art, minimal overdraw, MSAA + fixed foveated rendering.

---

## 4. Two-Part Build Roadmap

### Part 1 — Point-Break Wave & Riding Core (Playable Quest 2 APK)

Goal: Put on the Quest 2, drop straight into the takeoff zone at the end of a placeholder breakwater point, paddle into a clean peeling wave, steer/carve with the oar and headset lean, and ride the wall.

1. **Project Scaffold & Quest 2 Build Pipeline**
   - Godot 4.6 project configured for OpenXR (`arm64-v8a`), Mobile renderer, `godot_openxr_vendors` plugin, and desktop fallback mode.
   - Local export script + GitHub Actions workflow to build a sideloadable debug/release `.apk`.
2. **Synchronized Peeling Point-Break Wave Engine**
   - `WaveField.gd` analytical swell + shoaling peeling point-break wave sets.
   - Matching vertex/fragment `ocean.gdshader` with concave face shading, crest foam/whitewater line, and player-centered ring/clipmap mesh.
3. **SUP Board Buoyancy & Surf Physics**
   - Multi-point buoyancy (nose, tail, left rail, right rail) sampled from `WaveField`.
   - Wave-slope gravity drop-in, rail-edge carving lift, fin directional stability, drag, and gentle wipeout/recovery state.
4. **Two-Handed VR Paddle & Headset Lean Controls**
   - Quest 2 Touch controller tracking → two-hand SUP paddle placement + blade water interaction + haptics + splash VFX.
   - Calibrated headset lateral/fore-aft lean driving rail carve, trim speed, and balance feedback.
5. **Part 1 Gameplay Loop & Sideload Verification**
   - Spawn in the lineup beside a simple breakwater tip marker; sets roll in with lull timers.
   - Quick reset-to-lineup button, simple diegetic board-nose debug/ride readout (speed, ride time, wave state), and first tested `.apk` build.

### Part 2 — Rocky Breakwater, Paddle-Out & Polish

Goal: Expand the vertical slice into the full coastal journey from launch cove to breakwater tip to point-break lineup and back.

1. **Rocky Breakwater & Coastal World**
   - Modular rocky breakwater stretching out to the point (basalt boulders, armor rocks, channel marker beacon at the tip, headland cliffs, sky dome).
   - Shoreline foam & surging whitewater VFX along the breakwater wall, plus gentle collision/deflection physics near rocks.
2. **Sheltered Channel & Paddle-Out Mechanics**
   - Wave attenuation mask behind the breakwater so the paddle-out channel is calmer and sheltered while open swell rolls outside.
   - Subtle outward channel rip/current helping guide paddlers to the tip, plus realistic rebound chop near the rocks.
   - Seamless transition rounding the tip into the peeling takeoff zone (plus a quick "Jump to Lineup" shortcut on the menu button).
3. **Spatial Audio & Immersion**
   - 3D audio sources: crashing surf on the breakwater rocks, rolling wave face rush, gentle channel water lapping, dynamic paddle dip/stroke splash sounds, distant seabirds & coastal wind.
4. **Diegetic UI, Settings & Replayability**
   - Clean wrist/board-mounted menu for stance calibration, regular/goofy preference, left-hand vs. right-hand point break, lean sensitivity, horizon-lock comfort options, and wave size presets (Mellow / Clean Point / Overhead).
   - Ride stats (longest ride, distance, max speed, waves caught).

---

## 5. Planned Repository Structure

```text
breakwater-sup-vr/
├── docs/
│   └── BUILD_PLAN.md
├── godot/
│   ├── project.godot
│   ├── export_presets.cfg
│   ├── scenes/
│   │   ├── main.tscn
│   │   ├── world/           # Ocean mesh, sky, breakwater, reef landmarks
│   │   ├── player/          # XR rig, SUP board, two-handed paddle, desktop rig
│   │   └── ui/              # Diegetic board/wrist HUD & comfort menu
│   ├── scripts/
│   │   ├── water/           # WaveField analytical math & wave set manager
│   │   ├── physics/         # Board buoyancy, rail carve, paddle hydrodynamics
│   │   └── xr/              # OpenXR bootstrap, lean calibration, haptics
│   ├── shaders/
│   │   ├── ocean.gdshader
│   │   └── foam_spray.gdshader
│   └── addons/
│       └── godotopenxrvendors/
├── scripts/
│   └── build_apk.sh         # Headless Quest 2 APK build helper
└── .github/
    └── workflows/
        └── build-quest-apk.yml
```
