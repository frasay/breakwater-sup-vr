import * as THREE from 'three';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function applyDeadzoneNorm(val, deadzone, maxVal) {
  const mag = Math.abs(val);
  if (mag <= deadzone) return 0.0;
  return clamp((mag - deadzone) / Math.max(maxVal - deadzone, 0.01), 0.0, 1.0) * Math.sign(val);
}

/**
 * Horizon-locked WebXR local-floor rig for Meta Quest 2 Browser:
 * - Tracks board XZ, elevation, and yaw while keeping horizon level by default
 * - Calibrates neutral standing head pose and maps lateral/fore-aft lean to rail carving & trim
 * - Polls Quest 2 Touch controllers (grip poses, A/B/X/Y buttons, thumbsticks, haptics)
 * - Provides smooth keyboard + right-drag desktop fallback when outside VR
 */
export class XRSupRig {
  constructor(renderer, camera, supBoard, boardHud, settings) {
    this.renderer = renderer;
    this.camera = camera;
    this.supBoard = supBoard;
    this.boardHud = boardHud;
    this.settings = settings;

    this.leanDeadzoneM = 0.045;
    this.leanMaxLateralM = 0.26;
    this.leanMaxForeAftM = 0.24;

    this.originGroup = new THREE.Group();
    this.originGroup.add(camera);

    // Desktop camera height (overridden by XR head pose when presenting)
    this.camera.position.set(0, 1.66, 0.16);
    this._desktopYawOffset = 0.0;
    this._desktopPitch = -0.15;
    this._dragging = false;
    this.keys = {};

    this._neutralHeadLocal = new THREE.Vector3(0, 1.62, 0);
    this._calibrated = false;
    this._autoCalibrateTimer = 0.65;

    this._leftCtrl = null;
    this._rightCtrl = null;
    this._leftSource = null;
    this._rightSource = null;
    this._prevButtons = { a: false, b: false, menu: false };
    this._menuStickCooldown = 0.0;

    this.onStanceCalibrated = null;

    this._setupXRControllers();
    this._setupDesktopInput();
    this.syncToBoard(1.0);
  }

  _setupXRControllers() {
    const gloveGeo = new THREE.SphereGeometry(0.048, 10, 8);
    const gloveMat = new THREE.MeshStandardMaterial({ color: 0x2e8fb8, roughness: 0.55 });

    for (let i = 0; i < 2; i++) {
      const grip = this.renderer.xr.getControllerGrip(i);
      const glove = new THREE.Mesh(gloveGeo, gloveMat);
      grip.add(glove);
      this.originGroup.add(grip);

      const ctrl = this.renderer.xr.getController(i);
      ctrl.addEventListener('connected', (e) => {
        const src = e.data;
        if (src.handedness === 'left') {
          this._leftCtrl = grip;
          this._leftSource = src;
        } else if (src.handedness === 'right') {
          this._rightCtrl = grip;
          this._rightSource = src;
        }
      });
      ctrl.addEventListener('disconnected', (e) => {
        const src = e.data;
        if (src && src.handedness === 'left') {
          this._leftCtrl = null;
          this._leftSource = null;
        } else if (src && src.handedness === 'right') {
          this._rightCtrl = null;
          this._rightSource = null;
        }
      });
      this.originGroup.add(ctrl);
    }

    this.renderer.xr.addEventListener('sessionstart', () => {
      if (this.settings) this.settings.isVrActive = true;
      this._calibrated = false;
      this._autoCalibrateTimer = 0.65;
    });
    this.renderer.xr.addEventListener('sessionend', () => {
      if (this.settings) this.settings.isVrActive = false;
      this.camera.position.set(0, 1.66, 0.16);
    });
  }

  _setupDesktopInput() {
    window.addEventListener('keydown', (e) => {
      this.keys[e.code] = true;
      if (e.repeat) return;
      if (e.code === 'KeyR' && this.supBoard) this.supBoard.resetToLineup();
      else if (e.code === 'KeyC') this.calibrateStance();
      else if (e.code === 'KeyM' && this.boardHud) this.boardHud.toggleMenu();
      else if (this.settings) {
        if (e.code === 'Digit1') this.settings.cycleWavePreset();
        else if (e.code === 'Digit2') this.settings.toggleBreakDirection();
        else if (e.code === 'Digit3') this.settings.cycleLeanSensitivity();
        else if (e.code === 'Digit4') this.settings.cycleHorizonTilt();
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
    });
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mousedown', (e) => {
      if (e.button === 2) this._dragging = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) this._dragging = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this._dragging || this.renderer.xr.isPresenting) return;
      this._desktopYawOffset = clamp(this._desktopYawOffset - e.movementX * 0.004, -1.55, 1.55);
      this._desktopPitch = clamp(this._desktopPitch - e.movementY * 0.004, -0.75, 0.55);
    });
  }

  getTrackedHandsWorld() {
    if (!this.renderer.xr.isPresenting || !this._leftCtrl || !this._rightCtrl) {
      return null;
    }
    const leftPos = new THREE.Vector3();
    const rightPos = new THREE.Vector3();
    this._leftCtrl.getWorldPosition(leftPos);
    this._rightCtrl.getWorldPosition(rightPos);

    // Guard against uninitialized zero-poses during very first XR frame
    if (leftPos.distanceToSquared(rightPos) < 0.001) return null;

    const lQuat = new THREE.Quaternion();
    const rQuat = new THREE.Quaternion();
    this._leftCtrl.getWorldQuaternion(lQuat);
    this._rightCtrl.getWorldQuaternion(rQuat);

    return {
      leftPos,
      rightPos,
      leftForward: new THREE.Vector3(0, 0, -1).applyQuaternion(lQuat),
      rightForward: new THREE.Vector3(0, 0, -1).applyQuaternion(rQuat),
    };
  }

  pulseHaptics(hand, intensity, durationMs) {
    if (!this.settings || !this.settings.hapticsEnabled) return;
    const src = hand === 'left' ? this._leftSource : this._rightSource;
    const gp = src && src.gamepad;
    if (gp && gp.hapticActuators && gp.hapticActuators.length > 0) {
      gp.hapticActuators[0].pulse(clamp(intensity, 0.0, 1.0), durationMs);
    }
  }

  calibrateStance() {
    if (this.renderer.xr.isPresenting) {
      const xrCam = this.renderer.xr.getCamera(this.camera);
      // Camera local position inside originGroup
      const invOrigin = this.originGroup.matrixWorld.clone().invert();
      const headWorld = new THREE.Vector3();
      xrCam.getWorldPosition(headWorld);
      this._neutralHeadLocal.copy(headWorld).applyMatrix4(invOrigin);
    } else {
      this._neutralHeadLocal.set(0, 1.66, 0);
    }
    this._calibrated = true;
    if (this.onStanceCalibrated) this.onStanceCalibrated();
  }

  syncToBoard(delta) {
    if (!this.supBoard) return;
    this.originGroup.position.set(
      this.supBoard.position.x,
      this.supBoard.position.y + 0.075,
      this.supBoard.position.z
    );

    const tiltK = this.settings ? this.settings.horizonTiltFactor : 0.0;
    const targetPitch = this.supBoard.visualPitch * tiltK;
    const targetRoll = this.supBoard.visualRoll * tiltK;
    const smooth = clamp(delta * 18.0, 0.0, 1.0);

    this.originGroup.rotation.order = 'YXZ';
    this.originGroup.rotation.y = this.supBoard.yaw;
    this.originGroup.rotation.x = lerp(this.originGroup.rotation.x, targetPitch, smooth);
    this.originGroup.rotation.z = lerp(this.originGroup.rotation.z, targetRoll, smooth);
    this.originGroup.updateMatrixWorld(true);
  }

  step(delta) {
    if (!this.supBoard) return;
    this.syncToBoard(delta);

    if (this.renderer.xr.isPresenting) {
      this._processVRLeanAndButtons(delta);
    } else {
      this._processDesktopControls(delta);
    }
  }

  _processVRLeanAndButtons(delta) {
    if (!this._calibrated) {
      this._autoCalibrateTimer -= delta;
      if (this._autoCalibrateTimer <= 0.0) this.calibrateStance();
    }

    const xrCam = this.renderer.xr.getCamera(this.camera);
    const invOrigin = this.originGroup.matrixWorld.clone().invert();
    const headWorld = new THREE.Vector3();
    xrCam.getWorldPosition(headWorld);
    const headLocal = headWorld.applyMatrix4(invOrigin);

    const rawDx = headLocal.x - this._neutralHeadLocal.x;
    const rawDz = -(headLocal.z - this._neutralHeadLocal.z); // + = leaning forward toward nose

    const lat = applyDeadzoneNorm(rawDx, this.leanDeadzoneM, this.leanMaxLateralM);
    const fore = applyDeadzoneNorm(rawDz, this.leanDeadzoneM, this.leanMaxForeAftM);

    this.supBoard.leanLateral = lerp(this.supBoard.leanLateral, lat, clamp(delta * 12.0, 0, 1));
    this.supBoard.leanForeAft = lerp(this.supBoard.leanForeAft, fore, clamp(delta * 10.0, 0, 1));

    // Poll Quest 2 Touch controller standard WebXR gamepad mapping:
    // buttons[4] = A/X, buttons[5] = B/Y, buttons[3] = thumbstick press, axes[2..3] = thumbstick XY
    const lGp = this._leftSource && this._leftSource.gamepad;
    const rGp = this._rightSource && this._rightSource.gamepad;

    const aDown = Boolean((rGp && rGp.buttons[4]?.pressed) || (lGp && lGp.buttons[4]?.pressed));
    const bDown = Boolean((rGp && rGp.buttons[5]?.pressed) || (lGp && lGp.buttons[5]?.pressed));
    const menuDown = Boolean(lGp && lGp.buttons[3]?.pressed);

    if (aDown && !this._prevButtons.a) {
      if (this.boardHud && this.boardHud.menuOpen) this.boardHud.activateSelectedOption();
      else this.supBoard.resetToLineup();
    }
    if (bDown && !this._prevButtons.b) {
      this.calibrateStance();
    }
    if (menuDown && !this._prevButtons.menu && this.boardHud) {
      this.boardHud.toggleMenu();
    }
    this._prevButtons.a = aDown;
    this._prevButtons.b = bDown;
    this._prevButtons.menu = menuDown;

    const rx = rGp && rGp.axes.length >= 4 ? rGp.axes[2] : 0;
    const ry = rGp && rGp.axes.length >= 4 ? rGp.axes[3] : 0;
    const lx = lGp && lGp.axes.length >= 4 ? lGp.axes[2] : 0;
    const ly = lGp && lGp.axes.length >= 4 ? lGp.axes[3] : 0;

    if (this.boardHud && this.boardHud.menuOpen) {
      this._menuStickCooldown = Math.max(0.0, this._menuStickCooldown - delta);
      if (this._menuStickCooldown <= 0.0) {
        if (ry < -0.55 || ly < -0.55) {
          this.boardHud.moveSelection(-1);
          this._menuStickCooldown = 0.24;
        } else if (ry > 0.55 || ly > 0.55) {
          this.boardHud.moveSelection(1);
          this._menuStickCooldown = 0.24;
        } else if (Math.abs(rx) > 0.65 || Math.abs(lx) > 0.65) {
          this.boardHud.activateSelectedOption();
          this._menuStickCooldown = 0.28;
        }
      }
      this.supBoard.assistYawInput = 0.0;
    } else {
      const sx = Math.abs(rx) > Math.abs(lx) ? rx : lx;
      this.supBoard.assistYawInput = Math.abs(sx) > 0.18 ? sx : 0.0;
    }
  }

  _processDesktopControls(delta) {
    const targetLat = (this.keys['KeyD'] ? 1 : 0) - (this.keys['KeyA'] ? 1 : 0);
    const targetFore = ((this.keys['KeyW'] ? 1 : 0) - (this.keys['KeyS'] ? 1 : 0)) * 0.45;

    this.supBoard.leanLateral = lerp(this.supBoard.leanLateral, targetLat, clamp(delta * 9.0, 0, 1));
    this.supBoard.leanForeAft = lerp(this.supBoard.leanForeAft, targetFore, clamp(delta * 8.0, 0, 1));
    this.supBoard.assistYawInput = 0.0;

    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(this._desktopPitch, this._desktopYawOffset, 0);
  }
}
