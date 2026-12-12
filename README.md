# Breakwater SUP VR

A VR stand-up paddleboarding (SUP) surf game for **Meta Quest 2** in a crisp stylized coastal aesthetic — playable **instantly in Meta Quest Browser via WebXR** (no sideloading or Developer Mode required) or as a native sideloadable **Godot 4.6 OpenXR `.apk`**.

### Play Instantly in Meta Quest 2 Browser (WebXR)
Open **[https://frasay.github.io/breakwater-sup-vr/](https://frasay.github.io/breakwater-sup-vr/)** in the built-in **Meta Quest Browser** on your Quest 2 and tap **Enter VR**! *(Also works in 2D Desktop Preview in any regular browser.)*

Catch clean right-hander waves peeling off the tip of a rocky breakwater, steer and carve down the wave face by putting your two-handed SUP paddle into the water, and shift your weight with natural headset lean.

---

## Current Milestone: Part 1 — Point-Break Wave & Riding Core

Implemented & verified:
- **Synchronized Right-Hander Point-Break Wave Engine** (`WaveField` + `ocean.gdshader`): sets of 4 peeling waves + lulls over gentle background swell, shoaling along an angled reef contour with an advancing whitewater lip and clean glassy open face, plus breakwater lee shelter.
- **SUP Board Surf Physics** (`SupBoard`): 9'6" stylized surf-SUP with multi-point wave buoyancy, gravity drop-in, planing pocket drive, fin directional grip, rail banking, soft breakwater rock deflection, and wake spray.
- **Two-Handed VR Paddle Hydrodynamics** (`SupPaddle`): Quest 2 Touch controller tracking with automatic top T-grip / lower shaft hand detection, seamless left ↔ right side switching, unified lever-arm thrust + wave rudder/brace steering, proportional controller haptics, and splash VFX.
- **Headset Lean Carving & Horizon-Locked VR Comfort** (`XRSupRig`): auto-calibrated standing stance, lateral head lean for rail carving, fore-aft lean for nose acceleration vs. tail stall, and a horizon-locked camera rig by default (optional tilt slider in settings).
- **Diegetic Board-Nose HUD & Procedural Ocean Audio** (`BoardHud`, `CoastalAudio`): speed, ride timer, set ETA, balance indicator, toggleable Surf & Comfort Menu, and synthesized surf/splash audio.

---

## Controls

### Meta Quest 2 (Touch Controllers + Headset)
- **Paddle / Catch Wave:** Hold the paddle with both hands (higher hand = top T-grip, lower hand = shaft). Dip the blade into the water and pull aft to propel; swing across your body anytime to switch sides.
- **Steer on the Wave:** Dip and angle the paddle blade into the wave face as a rudder/brace, and **lean your headset** left/right to engage the rails (lean forward to accelerate, back to stall/pivot tighter).
- **A (Right) / X (Left):** Snap back to the lineup takeoff spot (or confirm in settings menu).
- **B (Right) / Y (Left):** Recalibrate neutral standing stance for headset lean.
- **Left Menu Button:** Open/close the board-front **Surf & Comfort Settings** (Wave Size, Right/Left Break, Lean Sensitivity, Horizon Tilt Comfort).
- **Thumbstick:** Navigate menu when open, or optional gentle yaw assist when seated.

### Desktop Preview Mode (No Headset Attached)
- **W / S:** Forward alternating paddle strokes / back-paddle
- **A / D:** Lean left / right rail
- **Q / E:** Dip paddle left / right as a wave rudder
- **Right-Click + Drag:** Look around
- **R:** Reset to lineup · **C:** Calibrate stance · **M:** Toggle settings menu · **1–4:** Cycle Wave Size / Break Direction / Lean Sensitivity / Horizon Tilt

---

## Getting the Sideloadable Quest 2 `.apk`

### Option 1: Download from GitHub Actions
Every push to `main` runs the headless physics verification suite and builds a ready-to-sideload APK under the **Actions → Build Meta Quest 2 APK → Artifacts (`breakwater-sup-vr-quest2-apk`)** tab.

### Option 2: Build Locally (Linux / Godot 4.6.3)
```bash
./scripts/build_apk.sh
```
The built APK is written to `build/breakwater-sup-vr-quest2.apk`.

### Sideload onto Meta Quest 2
- **SideQuest / Meta Quest Developer Hub:** Drag and drop `breakwater-sup-vr-quest2.apk` onto your connected Quest 2 (Developer Mode enabled).
- **ADB CLI:**
  ```bash
  adb install -r build/breakwater-sup-vr-quest2.apk
  ```
Then launch **Breakwater SUP VR** from **App Library → Unknown Sources** on your Quest 2.

---

## Roadmap

See [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md) for the full design:
- **Part 1 (Complete):** Peeling right-hander point-break wave, SUP surf physics, two-handed VR paddle, headset lean, horizon-locked comfort rig, and Quest 2 APK CI pipeline.
- **Part 2 (Next):** Sheltered launch cove, full rocky breakwater paddle-out journey with channel rip/current, surge chop along the boulders, spatial 3D coastal soundscape, and ride stats polish.
