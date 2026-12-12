import * as THREE from 'three';
import { createInkMaterial } from './inkMaterial.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Two-handed WebXR stand-up paddle with intuitive Quest 2 trigger gripping:
 *  - Top hand holds Top Trigger (index trigger) to grip the T-handle.
 *  - Lower hand holds Middle Trigger (grip/squeeze) to grip the lower shaft.
 *  - Smooth exponential pose & blade-velocity filtering for silky-smooth paddling & carving.
 *  - Monochrome 16mm ink-sketched visuals with subtle pulsing grip rings when holstered.
 */
export class SupPaddle {
  constructor(waveField, supBoard, xrRig, settings) {
    this.waveField = waveField;
    this.supBoard = supBoard;
    this.xrRig = xrRig;
    this.settings = settings;

    this.shaftLength = 1.88;
    this.bladeLength = 0.44;
    this.bladeWidth = 0.21;
    this.bladeDragGain = 215.0;
    this.rudderLiftGain = 150.0;

    this.group = new THREE.Group();
    this.splashGroup = new THREE.Group();

    this._prevBladeWorld = new THREE.Vector3();
    this._smoothBladeVel = new THREE.Vector3();
    this._hasPrevBlade = false;
    this._wasInWater = false;
    this._topIsRight = true;
    this._isGripped = false;
    this._prevGripCount = 0;

    // Smooth target pose buffers to filter controller micro-jitter
    this._targetPos = new THREE.Vector3();
    this._targetQuat = new THREE.Quaternion();
    this._poseInitialized = false;

    // Desktop animation state
    this._desktopStrokePhase = 0.0;
    this._desktopSide = 1.0;

    this.onBladeWaterEntered = null;

    this._buildVisual();
    this._buildSplashParticles();
  }

  _buildVisual() {
    const shaftMat = createInkMaterial({ tone: 0.14, contrast: 1.48, dotScale: 4.4, outline: 1.0, hatch: 0.85 });
    const bladeMat = createInkMaterial({ tone: 0.90, contrast: 1.32, dotScale: 4.8, outline: 1.0, hatch: 0.45 });
    const bandMat = createInkMaterial({ tone: 0.08, contrast: 1.5, dotScale: 4.2, outline: 1.0, hatch: 0.90 });

    // Ergonomic T-grip handle at local origin
    const tGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.12, 10), shaftMat);
    tGrip.rotation.z = Math.PI * 0.5;
    this.group.add(tGrip);

    // Subtle visual grip ring around T-grip (visible when holstered / waiting to grab)
    const ringGeo = new THREE.TorusGeometry(0.055, 0.008, 8, 18);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });
    this._topRing = new THREE.Mesh(ringGeo, ringMat);
    this._topRing.rotation.x = Math.PI * 0.5;
    this.group.add(this._topRing);

    // Shaft extending along -Y
    const shaftLen = this.shaftLength - this.bladeLength * 0.7;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, shaftLen, 10), shaftMat);
    shaft.position.y = -shaftLen * 0.5;
    this.group.add(shaft);

    // Lower-hand visual grip ring on shaft
    this._midRing = new THREE.Mesh(ringGeo, ringMat.clone());
    this._midRing.rotation.x = Math.PI * 0.5;
    this._midRing.position.y = -0.58;
    this.group.add(this._midRing);

    // 8-degree canted SUP blade
    const bladeHolder = new THREE.Group();
    bladeHolder.position.y = -(this.shaftLength - this.bladeLength * 0.5);
    bladeHolder.rotation.x = THREE.MathUtils.degToRad(-8.0);
    this.group.add(bladeHolder);

    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(this.bladeWidth, this.bladeLength, 0.020),
      bladeMat
    );
    bladeHolder.add(blade);

    // Crisp dark ink stripe on lower blade tip for high-contrast depth reading
    const tipStripe = new THREE.Mesh(
      new THREE.BoxGeometry(this.bladeWidth + 0.004, 0.11, 0.024),
      bandMat
    );
    tipStripe.position.y = -this.bladeLength * 0.34;
    bladeHolder.add(tipStripe);

    this.bladeTipMarker = new THREE.Object3D();
    this.bladeTipMarker.position.y = -this.bladeLength * 0.35;
    bladeHolder.add(this.bladeTipMarker);
  }

  _buildSplashParticles() {
    this._splashCount = 20;
    const geo = new THREE.IcosahedronGeometry(0.095, 0);
    const mat = createInkMaterial({ tone: 0.98, contrast: 1.4, dotScale: 5.0, outline: 0.85, hatch: 0.0 });
    this._splashMesh = new THREE.InstancedMesh(geo, mat, this._splashCount);
    this._splashMesh.frustumCulled = false;
    this._splashData = [];
    for (let i = 0; i < this._splashCount; i++) {
      this._splashData.push({ pos: new THREE.Vector3(0, -50, 0), vel: new THREE.Vector3(), life: 1.0 });
    }
    this._dummy = new THREE.Object3D();
    this.splashGroup.add(this._splashMesh);
  }

  step(delta) {
    if (!this.waveField || !this.supBoard) return;

    const vrHands = this.xrRig ? this.xrRig.getTrackedHandsWorld() : null;
    if (vrHands) {
      this._updatePoseFromVR(vrHands, delta);
    } else {
      this._isGripped = true;
      this._setGripRingsVisible(false);
      this._updatePoseFromDesktop(delta);
    }

    this.group.updateMatrixWorld(true);
    this._evaluateBladeHydrodynamics(delta, Boolean(vrHands));
  }

  _setGripRingsVisible(visible, pulse = 1.0) {
    if (this._topRing) {
      this._topRing.visible = visible;
      if (visible) this._topRing.scale.setScalar(pulse);
    }
    if (this._midRing) {
      this._midRing.visible = visible;
      if (visible) this._midRing.scale.setScalar(pulse);
    }
  }

  _applySmoothedPose(pos, quat, delta, responsiveness = 26.0) {
    if (!this._poseInitialized) {
      this.group.position.copy(pos);
      this.group.quaternion.copy(quat);
      this._poseInitialized = true;
      return;
    }
    const alpha = 1.0 - Math.exp(-responsiveness * delta);
    this.group.position.lerp(pos, alpha);
    this.group.quaternion.slerp(quat, alpha);
  }

  _updatePoseFromVR(hands, delta) {
    const autoMode = this.settings && this.settings.gripMode === 'auto';

    // Determine grip assignment:
    // Top hand = Top Trigger (index, buttons[0]); Lower hand = Middle Trigger (grip, buttons[1])
    let topHand = null; // 'left' | 'right' | null
    let botHand = null;

    if (autoMode) {
      const diff = hands.rightPos.y - hands.leftPos.y;
      if (diff > 0.10) this._topIsRight = true;
      else if (diff < -0.10) this._topIsRight = false;
      topHand = this._topIsRight ? 'right' : 'left';
      botHand = this._topIsRight ? 'left' : 'right';
    } else {
      const lTop = hands.leftTopTrigger;
      const rTop = hands.rightTopTrigger;
      const lMid = hands.leftMidTrigger;
      const rMid = hands.rightMidTrigger;

      // Primary ergonomic mapping: Top Trigger -> T-grip, Middle Trigger -> lower shaft
      if (rTop && lMid) {
        topHand = 'right';
        botHand = 'left';
      } else if (lTop && rMid) {
        topHand = 'left';
        botHand = 'right';
      } else if ((lTop || lMid) && (rTop || rMid)) {
        // Both hands squeezing same trigger type -> auto-assign higher hand to T-grip
        const diff = hands.rightPos.y - hands.leftPos.y;
        if (diff > 0.06) this._topIsRight = true;
        else if (diff < -0.06) this._topIsRight = false;
        topHand = this._topIsRight ? 'right' : 'left';
        botHand = this._topIsRight ? 'left' : 'right';
      } else if (rTop) {
        topHand = 'right';
      } else if (lTop) {
        topHand = 'left';
      } else if (lMid) {
        botHand = 'left';
      } else if (rMid) {
        botHand = 'right';
      }
    }

    const gripCount = (topHand ? 1 : 0) + (botHand ? 1 : 0);
    if (gripCount > this._prevGripCount && this.xrRig) {
      // Crisp tactile click when grabbing T-grip or shaft!
      if (topHand) this.xrRig.pulseHaptics(topHand, 0.32, 22);
      if (botHand) this.xrRig.pulseHaptics(botHand, 0.32, 22);
    }
    this._prevGripCount = gripCount;
    this._isGripped = gripCount > 0;

    if (topHand && botHand) {
      this._topIsRight = topHand === 'right';
      this._setGripRingsVisible(false);

      const topPos = topHand === 'right' ? hands.rightPos : hands.leftPos;
      const botPos = botHand === 'right' ? hands.rightPos : hands.leftPos;
      const botFwd = botHand === 'right' ? hands.rightForward : hands.leftForward;

      const shaftVec = new THREE.Vector3().subVectors(botPos, topPos);
      if (shaftVec.lengthSq() < 0.0025) shaftVec.set(0, -1, 0);
      const shaftDir = shaftVec.normalize();

      const bladeFace = botFwd.clone().addScaledVector(shaftDir, -botFwd.dot(shaftDir));
      if (bladeFace.lengthSq() < 0.01) {
        const bf = this.supBoard.getForwardXZ();
        bladeFace.copy(bf).addScaledVector(shaftDir, -bf.dot(shaftDir));
      }
      if (bladeFace.lengthSq() < 0.01) bladeFace.set(0, 0, 1);
      bladeFace.normalize();

      const upAxis = shaftDir.clone().negate();
      const bladeSide = new THREE.Vector3().crossVectors(shaftDir, bladeFace).normalize();
      bladeFace.crossVectors(bladeSide, shaftDir).normalize();

      const m = new THREE.Matrix4().makeBasis(bladeSide, upAxis, bladeFace);
      this._targetPos.copy(topPos);
      this._targetQuat.setFromRotationMatrix(m);
      this._applySmoothedPose(this._targetPos, this._targetQuat, delta, 28.0);
      return;
    }

    if (topHand || botHand) {
      // One-hand carry/transition: smoothly stays anchored to the gripping hand
      this._setGripRingsVisible(false);
      const hand = topHand || botHand;
      const handPos = hand === 'right' ? hands.rightPos : hands.leftPos;
      const handFwd = hand === 'right' ? hands.rightForward : hands.leftForward;
      const handDown = hand === 'right' ? hands.rightDown : hands.leftDown;

      const shaftDir = handDown.clone().lerp(new THREE.Vector3(0, -1, 0), 0.55).normalize();
      const upAxis = shaftDir.clone().negate();
      const bladeFace = handFwd.clone().addScaledVector(shaftDir, -handFwd.dot(shaftDir));
      if (bladeFace.lengthSq() < 0.01) bladeFace.copy(this.supBoard.getForwardXZ());
      bladeFace.normalize();
      const bladeSide = new THREE.Vector3().crossVectors(shaftDir, bladeFace).normalize();
      bladeFace.crossVectors(bladeSide, shaftDir).normalize();

      const m = new THREE.Matrix4().makeBasis(bladeSide, upAxis, bladeFace);
      this._targetQuat.setFromRotationMatrix(m);
      this._targetPos.copy(handPos);
      if (botHand && !topHand) {
        // Offset upward so lower hand sits naturally at the mid-shaft grip point
        this._targetPos.addScaledVector(upAxis, 0.58);
      }
      this._applySmoothedPose(this._targetPos, this._targetQuat, delta, 20.0);
      return;
    }

    // Neither trigger held -> float cleanly in front of rider with pulsing grip rings
    const pulse = 1.0 + Math.sin(performance.now() * 0.006) * 0.14;
    this._setGripRingsVisible(true, pulse);

    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.supBoard.yaw);
    const topLocal = new THREE.Vector3(-0.30, 1.30, -0.44);
    const botLocal = new THREE.Vector3(0.32, 0.96, -0.46);
    const topWorld = topLocal.applyQuaternion(qYaw).add(this.supBoard.position);
    const botWorld = botLocal.applyQuaternion(qYaw).add(this.supBoard.position);

    const shaftDir = new THREE.Vector3().subVectors(botWorld, topWorld).normalize();
    const upAxis = shaftDir.clone().negate();
    const bf = this.supBoard.getForwardXZ();
    const bladeFace = bf.clone().addScaledVector(shaftDir, -bf.dot(shaftDir)).normalize();
    const bladeSide = new THREE.Vector3().crossVectors(shaftDir, bladeFace).normalize();
    bladeFace.crossVectors(bladeSide, shaftDir).normalize();

    const m = new THREE.Matrix4().makeBasis(bladeSide, upAxis, bladeFace);
    this._targetPos.copy(topWorld);
    this._targetQuat.setFromRotationMatrix(m);
    this._applySmoothedPose(this._targetPos, this._targetQuat, delta, 10.0);
  }

  _updatePoseFromDesktop(delta) {
    const keys = this.xrRig ? this.xrRig.keys : {};
    const fwdIn = (keys['KeyW'] ? 1 : 0) - (keys['KeyS'] ? 1 : 0);
    const dipLeft = Boolean(keys['KeyQ']);
    const dipRight = Boolean(keys['KeyE']);

    if (dipLeft) this._desktopSide = -1.0;
    else if (dipRight) this._desktopSide = 1.0;

    let topLocal = new THREE.Vector3(-0.34, 1.24, -0.38);
    let botLocal = new THREE.Vector3(0.46, 0.96, -0.44);

    if (Math.abs(fwdIn) > 0.1) {
      this._desktopStrokePhase += delta * 5.2 * Math.sign(fwdIn);
      if (!dipLeft && !dipRight && this._desktopStrokePhase > Math.PI * 4) {
        this._desktopStrokePhase -= Math.PI * 4;
        this._desktopSide = -this._desktopSide;
      }
      const sweepZ = -Math.cos(this._desktopStrokePhase) * 0.62;
      const liftY = Math.max(Math.sin(this._desktopStrokePhase), -0.35) * 0.34;
      topLocal.set(-this._desktopSide * 0.10, 1.50 - liftY * 0.2, sweepZ * 0.35 - 0.12);
      botLocal.set(this._desktopSide * 0.48, 0.62 + liftY, sweepZ - 0.15);
    } else if (dipLeft || dipRight) {
      topLocal.set(-this._desktopSide * 0.12, 1.38, 0.10);
      botLocal.set(this._desktopSide * 0.56, 0.48, 0.38);
    }

    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.supBoard.yaw);
    const boardPos = this.supBoard.position;
    const topWorld = topLocal.applyQuaternion(qYaw).add(boardPos);
    const botWorld = botLocal.applyQuaternion(qYaw).add(boardPos);

    const shaftDir = new THREE.Vector3().subVectors(botWorld, topWorld).normalize();
    const upAxis = shaftDir.clone().negate();
    const bf = this.supBoard.getForwardXZ();
    const bladeFace = bf.clone().addScaledVector(shaftDir, -bf.dot(shaftDir)).normalize();
    const bladeSide = new THREE.Vector3().crossVectors(shaftDir, bladeFace).normalize();
    bladeFace.crossVectors(bladeSide, shaftDir).normalize();

    const m = new THREE.Matrix4().makeBasis(bladeSide, upAxis, bladeFace);
    this._targetPos.copy(topWorld);
    this._targetQuat.setFromRotationMatrix(m);
    this._applySmoothedPose(this._targetPos, this._targetQuat, delta, 18.0);
  }

  _evaluateBladeHydrodynamics(delta, vrTracked) {
    const bladePos = new THREE.Vector3();
    this.bladeTipMarker.getWorldPosition(bladePos);

    if (!this._hasPrevBlade) {
      this._prevBladeWorld.copy(bladePos);
      this._smoothBladeVel.set(0, 0, 0);
      this._hasPrevBlade = true;
      return;
    }

    const rawVel = new THREE.Vector3().subVectors(bladePos, this._prevBladeWorld).divideScalar(Math.max(delta, 0.001));
    this._prevBladeWorld.copy(bladePos);
    // Low-pass filter blade velocity for buttery-smooth stroke & rudder feel
    const velAlpha = 1.0 - Math.exp(-20.0 * delta);
    this._smoothBladeVel.lerp(rawVel, velAlpha);

    const sample = this.waveField.sampleFull(bladePos.x, bladePos.z);
    const waveH = sample.height;
    const waterVel = sample.waterVelocity;

    const submergeDepth = waveH - bladePos.y;
    const immersion = clamp((submergeDepth + this.bladeLength * 0.35) / this.bladeLength, 0.0, 1.0);
    const inWater = this._isGripped && submergeDepth > -0.06;

    if (inWater && !this._wasInWater) {
      const intensity = clamp(this._smoothBladeVel.length() / 4.0, 0.25, 1.0);
      if (this.onBladeWaterEntered) this.onBladeWaterEntered(intensity);
      if (vrTracked && this.xrRig) this.xrRig.pulseHaptics(this._topIsRight ? 'left' : 'right', 0.30, 40);
    }
    this._wasInWater = inWater;

    const vRel = new THREE.Vector3().subVectors(this._smoothBladeVel, waterVel);
    const vRelHoriz = new THREE.Vector3(vRel.x, 0.0, vRel.z);
    const relSpeed = vRelHoriz.length();

    this._updateSplashParticles(
      delta,
      bladePos.x,
      waveH + 0.04,
      bladePos.z,
      this._isGripped && immersion > 0.12 && relSpeed > 1.15
    );

    if (!this._isGripped || immersion <= 0.02 || relSpeed < 0.05) return;

    const faceN = new THREE.Vector3(0, 0, 1).applyQuaternion(this.group.quaternion);
    const faceHoriz = new THREE.Vector3(faceN.x, 0.0, faceN.z);
    if (faceHoriz.lengthSq() < 0.01) faceHoriz.copy(this.supBoard.getForwardXZ());
    else faceHoriz.normalize();

    const vDotN = vRelHoriz.dot(faceHoriz);
    const forceNormal = faceHoriz.clone().multiplyScalar(
      -(vDotN * Math.abs(vDotN) * 0.35 + vDotN * 0.85) * this.bladeDragGain * immersion
    );
    const forceRudder = vRelHoriz.clone().multiplyScalar(
      -clamp(relSpeed, 0.0, 8.0) * 0.24 * this.rudderLiftGain * immersion
    );

    const totalForce = forceNormal.add(forceRudder);
    if (totalForce.length() > 820.0) totalForce.setLength(820.0);

    const lever = new THREE.Vector3().subVectors(bladePos, this.supBoard.position);
    const fwd = this.supBoard.getForwardXZ();
    const right = this.supBoard.getRightXZ();
    const rx = lever.dot(right);
    const rz = -lever.dot(fwd);
    const fx = totalForce.dot(right);
    const fz = -totalForce.dot(fwd);

    const torqueY = (rz * fx - rx * fz) * 0.72;
    this.supBoard.applyPaddleHydroForce(totalForce, torqueY, immersion);

    if (vrTracked && this.xrRig) {
      const bite = clamp(totalForce.length() / 420.0, 0.0, 1.0) * immersion;
      if (bite > 0.06) {
        this.xrRig.pulseHaptics(this._topIsRight ? 'left' : 'right', bite * 0.55, 32);
        this.xrRig.pulseHaptics(this._topIsRight ? 'right' : 'left', bite * 0.25, 32);
      }
    }
  }

  _updateSplashParticles(delta, x, y, z, emitting) {
    for (let i = 0; i < this._splashCount; i++) {
      const s = this._splashData[i];
      s.life += delta * 2.4;
      if (s.life >= 1.0 && emitting) {
        s.pos.set(x + (Math.random() - 0.5) * 0.22, y, z + (Math.random() - 0.5) * 0.22);
        s.vel.set((Math.random() - 0.5) * 2.2, 1.6 + Math.random() * 1.8, (Math.random() - 0.5) * 2.2);
        s.life = 0.0;
      } else {
        s.vel.y -= 8.5 * delta;
        s.pos.addScaledVector(s.vel, delta);
      }
      const sc = s.life < 1.0 ? Math.sin(s.life * Math.PI) * 1.2 : 0.001;
      this._dummy.position.copy(s.pos);
      this._dummy.scale.setScalar(Math.max(sc, 0.001));
      this._dummy.updateMatrix();
      this._splashMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._splashMesh.instanceMatrix.needsUpdate = true;
  }
}
