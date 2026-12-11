# Breakwater SUP VR

A standalone VR stand-up paddleboarding (SUP) surf game built for **Meta Quest 2** (sideloadable Android OpenXR `.apk`).

Paddle a stand-up paddleboard out beside a rugged rocky breakwater to the end of the point, line up for clean sets of peeling point-break waves, paddle to drop in, and carve down the wave face using your two-handed paddle in the water plus natural headset weight-shift lean.

## Planned Architecture & Stack

- **Engine:** Godot 4.6 (MIT open-source, text-based scenes/scripts, native OpenXR 1.1/1.0 support)
- **VR Target:** Meta Quest 2 (`arm64-v8a` Android APK via Godot OpenXR Vendors plugin, Mobile Vulkan / GLES3 renderer targeting 72 Hz)
- **Sideloading:** Ready-to-install `.apk` via SideQuest, Meta Quest Developer Hub (MQDH), or `adb install`, built locally and via GitHub Actions CI
- **Desktop Testing Mode:** Keyboard + mouse fallback camera/controls for rapid physics and shader iteration without a headset

## Build Phases

See [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md) for the full technical design, physics model, VR comfort plan, and milestone checklist:

- **Part 1 — The Point-Break Wave & Riding Core:** Synchronized CPU/GPU peeling point-break wave simulation, two-handed VR paddle physics with controller haptics, headset-lean rail carving & balance, lineup takeoff loop, and first sideloadable Quest 2 APK.
- **Part 2 — The Rocky Breakwater & Paddle-Out:** Sheltered launch cove, rugged rocky breakwater with surf surge and channel current, full paddle-out to the breakwater tip, spatial ocean audio, diegetic board/wrist HUD, and comfort/stance settings.

## Status

Planning & repository initialization complete. Ready to begin **Part 1**.
